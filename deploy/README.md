# deploy/

`deploy.sh` disalin CI/CD ke VPS lalu dijalankan di sana (dev: push ke `main`, prod: tag `vX.Y.Z`).

1. Tarik image baru.
2. Backup database ke `deploy/backups/` (7 terakhir disimpan). Backup gagal = deploy berhenti.
3. Jalankan migration dengan image baru. Gagal = deploy berhenti, versi lama tetap jalan.
4. Nyalakan versi baru dan tunggu healthcheck. Tidak sehat = versi sebelumnya dinyalakan lagi, run tetap merah.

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
