#!/usr/bin/env bash
# Tunnel HTTPS publik (Cloudflare quick tunnel) ke backend lokal, untuk tes login OAuth Instagram/Facebook/TikTok.
# URL quick tunnel berganti setiap kali dijalankan: script ini mengisi OAUTH_REDIRECT_BASE_URL di .env,
# me-restart backend (nodemon), lalu menampilkan redirect URI yang harus didaftarkan di Meta/TikTok.
# Matikan dengan: pkill -f "cloudflared tunnel"
set -euo pipefail

cd "$(dirname "$0")/.."

CLOUDFLARED="$(command -v cloudflared || echo "$HOME/.local/bin/cloudflared")"
if [ ! -x "$CLOUDFLARED" ]; then
  echo "cloudflared tidak ditemukan. Pasang dulu: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" >&2
  exit 1
fi

PORT="$(grep -E '^PORT=' .env | cut -d= -f2 || true)"
PORT="${PORT:-4000}"
LOG=logs/cloudflared.log
mkdir -p logs

# satu tunnel saja: yang lama dimatikan supaya URL di .env selalu yang aktif
pkill -f "cloudflared tunnel" 2>/dev/null || true
sleep 1

# http2 (TCP), bukan QUIC (UDP): koneksi QUIC sering putus di jaringan yang membatasi UDP
setsid nohup "$CLOUDFLARED" tunnel --no-autoupdate --protocol http2 --url "http://localhost:$PORT" >"$LOG" 2>&1 </dev/null &

URL=""
for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
  [ -n "$URL" ] && break
  sleep 1
done
if [ -z "$URL" ]; then
  echo "Tunnel gagal dibuat, cek $LOG" >&2
  exit 1
fi

if grep -qE '^OAUTH_REDIRECT_BASE_URL=' .env; then
  sed -i "s#^OAUTH_REDIRECT_BASE_URL=.*#OAUTH_REDIRECT_BASE_URL=$URL#" .env
else
  echo "OAUTH_REDIRECT_BASE_URL=$URL" >>.env
fi

# nodemon hanya mengawasi src/*.ts, jadi perubahan .env baru terbaca setelah restart
touch src/index.ts

echo ""
echo "Tunnel aktif: $URL  (-> localhost:$PORT, log: $LOG)"
echo "OAUTH_REDIRECT_BASE_URL di .env sudah diperbarui, backend di-restart."
echo ""
echo "Daftarkan redirect URI ini:"
echo "  Facebook  (Facebook Login > Settings > Valid OAuth Redirect URIs):"
echo "    $URL/api/marketing-social-accounts/oauth/facebook/callback"
echo "  Instagram (API setup with Instagram login > Business login settings > OAuth redirect URIs):"
echo "    $URL/api/marketing-social-accounts/oauth/instagram/callback"
echo "  TikTok    (Login Kit > Redirect URI):"
echo "    $URL/api/marketing-social-accounts/oauth/tiktok/callback"
