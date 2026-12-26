#!/usr/bin/env bash
# Deploy backend Luma di VPS, dijalankan CI/CD lewat SSH (lihat .github/workflows):
#   samakan koneksi luma-mcp -> tarik image -> backup database -> migration -> nyalakan versi baru -> tunggu sehat.
# Versi baru tidak sehat = versi sebelumnya dinyalakan lagi, dan script tetap gagal supaya run-nya merah.
#
# Variabel wajib: APP_DIR, IMAGE_TAG, CONTAINER_PREFIX, BACKEND_PORT. Opsional: GHCR_USER + GHCR_TOKEN,
# SMTP_USER + SMTP_PASSWORD (akun pengirim email),
# BACKUP_KEEP (jumlah backup yang disimpan, default 7), HEALTH_TIMEOUT (detik, default 150).
#
# Isi log aplikasi dan migration TIDAK dicetak ke sini, karena log GitHub Actions repo publik bisa dibaca siapa
# saja. Semuanya ada di VPS: $APP_DIR/deploy/logs/.
#
# Rollback otomatis hanya mengembalikan aplikasi, bukan database: migration harus tetap bisa dipakai versi
# sebelumnya (tambah kolom dulu, hapus kolom di rilis berikutnya). Mengembalikan database dari backup adalah
# keputusan manusia, karena data yang masuk setelah backup ikut hilang: lihat deploy/README.md.
set -Eeuo pipefail
umask 077

: "${APP_DIR:?}" "${IMAGE_TAG:?}" "${CONTAINER_PREFIX:?}" "${BACKEND_PORT:?}"
BACKUP_KEEP=${BACKUP_KEEP:-7}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-150}
SERVICE=backend
CONTAINER="${CONTAINER_PREFIX}-${SERVICE}"

cd "$APP_DIR"
test -f .env.docker || { echo ".env.docker belum ada di $APP_DIR"; exit 1; }
mkdir -p deploy/logs deploy/backups
LOG="deploy/logs/$(date +%Y%m%d-%H%M%S)-${IMAGE_TAG}.log"
LAST_GOOD_COMPOSE=deploy/docker-compose.last-good.yml

# Dev & prod berbagi satu VPS kecil: deploy antre satu per satu.
LOCK=/tmp/luma-deploy.lock
[ -e "$LOCK" ] || (umask 000; : > "$LOCK")
exec 9<"$LOCK" # dibuka untuk dibaca saja, supaya user deploy yang berbeda bisa berbagi kunci
flock -w 900 9 || { echo "Deploy lain masih berjalan lebih dari 15 menit"; exit 1; }

write_env() {
  printf 'IMAGE_TAG=%s\nCONTAINER_PREFIX=%s\nBACKEND_PORT=%s\n' "$1" "$CONTAINER_PREFIX" "$BACKEND_PORT" > .env
}

wait_healthy() {
  local status=missing deadline=$((SECONDS + HEALTH_TIMEOUT))
  while [ "$SECONDS" -lt "$deadline" ]; do
    status=$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2>/dev/null || echo missing)
    case "$status" in healthy) return 0 ;; unhealthy) break ;; esac
    sleep 3
  done
  echo "$CONTAINER tidak sehat ($status)"
  return 1
}

# Versi yang sedang jalan dibaca dari container-nya, bukan dari .env (bisa tertinggal kalau deploy terputus).
PREVIOUS_TAG=$(docker inspect -f '{{.Config.Image}}' "$CONTAINER" 2>/dev/null | sed 's/.*://' || true)

# compose versi lama dipakai lagi, karena docker-compose.yml di folder ini sudah milik versi baru
restore_compose() {
  if [ -f "$LAST_GOOD_COMPOSE" ]; then cp "$LAST_GOOD_COMPOSE" docker-compose.yml; fi
}

# Gagal sebelum versi baru dinyalakan: container lama tidak pernah disentuh.
stop_deploy() {
  restore_compose
  echo "::error::$1, jadi deploy dihentikan. Versi lama tetap jalan. Log di VPS: $APP_DIR/$LOG"
  exit 1
}

rollback() {
  docker logs --tail 200 "$CONTAINER" >> "$LOG" 2>&1 || true
  echo "Log lengkap di VPS: $APP_DIR/$LOG"
  if [ -z "$PREVIOUS_TAG" ] || [ "$PREVIOUS_TAG" = "$IMAGE_TAG" ]; then
    echo "::error::Deploy $IMAGE_TAG gagal dan tidak ada versi sebelumnya untuk dikembalikan"
    exit 1
  fi
  echo "Mengembalikan versi sebelumnya: $PREVIOUS_TAG"
  restore_compose
  export IMAGE_TAG="$PREVIOUS_TAG"
  write_env "$PREVIOUS_TAG"
  if docker compose up -d --no-build --remove-orphans >> "$LOG" 2>&1 && wait_healthy; then
    echo "::error::Versi baru gagal. $PREVIOUS_TAG sudah berjalan lagi dan sehat"
  else
    echo "::error::Versi baru gagal DAN rollback ke $PREVIOUS_TAG gagal. Periksa VPS sekarang"
  fi
  exit 1
}

# Backup dengan pg_dump yang versinya sama dengan server. Koneksinya dibaca backend dari .env.docker.
backup_database() {
  local env_file file major
  env_file=$(mktemp)
  # shellcheck disable=SC2064
  trap "rm -f '$env_file'" RETURN
  docker compose run --rm --no-deps -T "$SERVICE" node deploy/pg-env.js > "$env_file" 2>> "$LOG" || return 1
  major=$(sed -n 's/^PG_MAJOR=//p' "$env_file")
  [ -n "$major" ] || return 1
  file="deploy/backups/$(date +%Y%m%d-%H%M%S)-sebelum-${IMAGE_TAG}.dump"
  if ! docker run --rm --network data-net --add-host host.docker.internal:host-gateway --env-file "$env_file" \
    "postgres:${major}-alpine" pg_dump --format=custom --no-owner > "$file.part" 2>> "$LOG"; then
    rm -f "$file.part"
    return 1
  fi
  mv "$file.part" "$file"
  echo "Backup database: $APP_DIR/$file ($(du -h "$file" | cut -f1))"
  # nama file diawali tanggal, jadi urutan nama = urutan waktu
  find deploy/backups -name '*.dump' | sort -r | tail -n "+$((BACKUP_KEEP + 1))" | xargs -r rm -f
  find deploy/logs -name '*.log' | sort -r | tail -n +21 | xargs -r rm -f
}

# Menulis satu nilai ke .env.docker hanya bila berbeda. Tanda kutip tunggal supaya compose tidak mengartikan `$`.
set_env() {
  local line="$1='$2'" rest
  if grep -qxF -- "$line" .env.docker; then return 0; fi
  rest=$(grep -v "^$1=" .env.docker || true)
  # lewat file sementara: gagal menulis (mis. disk penuh) tidak merusak pengaturan yang ada
  { cp -p .env.docker .env.docker.new && printf '%s\n%s\n' "$rest" "$line" > .env.docker.new \
    && mv .env.docker.new .env.docker; } || return 1
  echo "Pengaturan $1 diperbarui"
}

# luma-mcp jalan di VPS yang sama, jadi key-nya diambil langsung dari container-nya: ganti key di sana cukup diikuti
# deploy ulang di sini. Yang dicetak hanya nama pengaturannya. Tanpa luma-mcp, isi .env.docker dibiarkan.
sync_luma_mcp() {
  local settings api_key secret
  settings=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' luma-mcp 2>/dev/null) || {
    echo "luma-mcp tidak ditemukan, koneksinya tidak diubah"
    return 0
  }
  api_key=$(sed -n 's/^MCP_USER_API_KEY=//p' <<< "$settings")
  secret=$(sed -n 's/^LUMA_CONTEXT_SECRET=//p' <<< "$settings")
  if [ -n "$api_key" ]; then
    set_env LUMA_MCP_URL http://luma-mcp:8090/mcp || return 1
    set_env LUMA_MCP_API_KEY "$api_key" || return 1
  fi
  if [ -n "$secret" ]; then set_env LUMA_CONTEXT_SECRET "$secret" || return 1; fi
}

# Akun pengirim email datang dari secret GitHub. Secret yang kosong tidak menghapus isi .env.docker.
sync_mail() {
  if [ -n "${SMTP_USER:-}" ]; then set_env SMTP_USER "$SMTP_USER" || return 1; fi
  if [ -n "${SMTP_PASSWORD:-}" ]; then set_env SMTP_PASSWORD "$SMTP_PASSWORD" || return 1; fi
}

# Sandi antara backend dan container whatsapp, dibuat sekali di VPS. Harus ada sebelum perintah `docker compose` apa pun.
ensure_whatsapp_env() {
  if [ -s .env.whatsapp ]; then return 0; fi
  local auth
  auth="luma:$(openssl rand -hex 24)" || return 1
  printf 'APP_BASIC_AUTH=%s\nWHATSAPP_GATEWAY_AUTH=%s\n' "$auth" "$auth" > .env.whatsapp
  echo "Sandi layanan WhatsApp dibuat"
}

export IMAGE_TAG CONTAINER_PREFIX BACKEND_PORT
for net in proxy-net data-net; do docker network inspect "$net" >/dev/null 2>&1 || docker network create "$net" >/dev/null; done

ensure_whatsapp_env || stop_deploy "Sandi layanan WhatsApp tidak bisa dibuat"
echo "Deploy $IMAGE_TAG (sekarang: ${PREVIOUS_TAG:-belum ada})"
if [ -n "${GHCR_TOKEN:-}" ]; then
  echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null
  trap 'docker logout ghcr.io >/dev/null 2>&1 || true' EXIT
  docker compose pull --quiet "$SERVICE"
  docker logout ghcr.io >/dev/null
fi

sync_luma_mcp || stop_deploy "Pengaturan luma-mcp tidak bisa ditulis ke .env.docker"
sync_mail || stop_deploy "Pengaturan email tidak bisa ditulis ke .env.docker"
backup_database || stop_deploy "Backup database gagal"

# Migration dengan image baru dulu: gagal = deploy berhenti, container lama tetap jalan.
docker compose run --rm --no-deps -T "$SERVICE" npm run migrate:prod >> "$LOG" 2>&1 || stop_deploy "Migration gagal"
echo "Migration selesai"

write_env "$IMAGE_TAG"
docker compose up -d --no-build --remove-orphans >> "$LOG" 2>&1 || rollback
wait_healthy || rollback

cp docker-compose.yml "$LAST_GOOD_COMPOSE"
docker image prune -f >/dev/null || true
docker compose ps
echo "Deploy $IMAGE_TAG selesai dan sehat"
