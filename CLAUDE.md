# luma-backend

Backend LUMA: Express 5, TypeScript, Sequelize, PostgreSQL. Struktur folder, konvensi API, dan endpoint ada di `README.md`.
Aturan ini berlaku untuk semua yang menulis kode di sini, manusia maupun AI.

## Pola modul (`src/services/<nama>/`)

- `route.ts` (`router.ts` di sebagian modul) → `controller.ts` → `service.ts` → `repository.ts` → `model.ts`; tipe input di `types.ts`.
- Controller hanya membaca request dan mengirim balasan (`sendSuccess`, `sendPaginated`, `handleError`). Aturan bisnis di service, query di repository.
- Modul yang aturannya banyak memisahkannya ke file bernama jelas, contoh: `transactions/pricing.ts`, `validation.ts`, `payment.ts`.
- HTTP ke layanan luar hanya lewat `src/clients/`.

## Aturan

- Satu fungsi satu tugas. Kalau lewat sekitar 70 baris, pecah menurut langkahnya. Jangan menambah panjang fungsi yang sudah panjang.
- Cari dulu fungsi yang sudah ada sebelum membuat baru (`src/utils`, `services/access`, repository modul lain).
- Isian salah: `throw invalid('field', 'pesan')`. Error lain memakai kelas di `utils/app-error.ts`. Pesan untuk pengguna berbahasa Indonesia.
- Menu dijaga `requireMenu`; data per cabang dijaga `branchCondition` / `assertBranchAccess`. Selalu batasi dengan `owner_id`.
- Query banyak data sekaligus (`IN`, `bulkCreate`), bukan satu query per baris. Jangan menunggu layanan luar di dalam transaksi database.
- Perubahan tabel hanya lewat file baru di `migrations/`, lengkap dengan `down`. Migration yang sudah masuk main tidak diubah.
- Komentar menjelaskan alasan, bukan mengulang kodenya. Kode yang tidak dipakai dihapus. Rahasia tidak pernah masuk git atau log.

## Sebelum PR

`npm run typecheck && npm run build && npm test`, lalu `npm run test:db && npm run migrate:prod && npm run test:api` (butuh PostgreSQL kosong).
Endpoint baru mendapat tes di `tests/api.test.ts` dan baris di `README.md`.
