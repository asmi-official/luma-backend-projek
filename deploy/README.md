# deploy/

`deploy.sh` disalin CI/CD ke VPS lalu dijalankan di sana (dev: push ke `main`, prod: tag `vX.Y.Z`).

1. Buat `.env.whatsapp` kalau belum ada (sandi antara backend dan container `whatsapp`), lalu tarik image baru.
2. Samakan koneksi ke luma-mcp: `LUMA_MCP_URL`, `LUMA_MCP_API_KEY`, dan `LUMA_CONTEXT_SECRET` di `.env.docker` diisi dari
   container `luma-mcp`. Setelah mengganti key di luma-mcp, jalankan ulang deploy backend.
3. Akun pengirim email (`SMTP_USER`, `SMTP_PASSWORD`) diisi dari secret GitHub dengan nama yang sama. Setelah mengganti
   secret-nya, jalankan ulang deploy.
4. Backup database ke `deploy/backups/` (7 terakhir disimpan). Backup gagal = deploy berhenti.
5. Jalankan migration dengan image baru. Gagal = deploy berhenti, versi lama tetap jalan.
6. Nyalakan versi baru dan tunggu healthcheck. Tidak sehat = versi sebelumnya dinyalakan lagi, run tetap merah.

Container `<prefix>-whatsapp` mengirim struk PDF lewat WhatsApp milik Owner. Nomor yang tertaut ada di volume `whatsapp`:
jangan dihapus, karena semua Owner harus menghubungkan ulang. Versinya dikunci di `docker-compose.yml`; kalau WhatsApp
berhenti menerima versi lama, naikkan versinya di sana.

Log aplikasi dan migration tidak dicetak di GitHub Actions. Isinya ada di `deploy/logs/` di folder aplikasi VPS.

## Aturan migration

Rollback otomatis tidak mengubah database, jadi migration harus tetap bisa dipakai versi sebelumnya: tambah kolom atau
tabel dulu, dan hapus yang lama di rilis berikutnya.

## Mengembalikan database dari backup

Semua data yang masuk setelah backup akan hilang, jadi lakukan hanya kalau memang perlu. Di folder aplikasi VPS:

```sh
docker compose stop backend
docker exec -i <container-postgres> pg_restore -U <user> -d <database> --clean --if-exists --no-owner \
  --single-transaction < deploy/backups/<file>.dump
docker compose up -d
```

Backup ini ada di VPS yang sama dengan databasenya. Ia melindungi dari migration yang salah, bukan dari VPS yang rusak
atau hilang. Untuk itu perlu salinan terjadwal di luar VPS.
