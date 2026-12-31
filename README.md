# luma-backend-projek

Backend REST API untuk Luma CRM — TypeScript, Express 5, Sequelize, PostgreSQL.

## Tech Stack

- **Runtime**: Node.js
- **Language**: TypeScript
- **Framework**: Express 5
- **ORM**: Sequelize 6
- **Database**: PostgreSQL
- **Migration**: Umzug 3
- **Auth**: JWT (access token 15m + refresh token 7d)
- **Upload**: Multer (memoryStorage) → disk
- **Logger**: Winston + Morgan
- **Password**: bcrypt
- **Enkripsi**: AES-256-GCM (credential payment gateway)

## Mulai Cepat

```bash
npm install
cp .env.example .env     # lalu sesuaikan isinya

npm run migrate          # siapkan struktur tabel
npm run dev              # jalan di http://localhost:4000
```

## Struktur Folder

```
luma-backend-projek/
├── migrations/                         # File migration (dijalankan berurutan)
├── src/
│   ├── index.ts                        # Entry point + static file /files
│   ├── databases/
│   │   ├── index.ts                    # Koneksi, auto-load model, registrasi asosiasi
│   │   ├── migrator.ts                 # Konfigurasi Umzug
│   │   └── migrate.ts                  # CLI migration (up/down/status)
│   ├── clients/
│   │   ├── midtrans.ts                 # HTTP client Midtrans: verifikasi credential, QRIS, VA, dan e-wallet
│   │   ├── middleware-ai.ts            # HTTP client ke Middleware AI (akun Gemini, login, dll)
│   │   ├── social-media.ts             # kontrak client sosial media + registri platform
│   │   ├── meta.ts                     # Facebook Page & Instagram: tes token, perpanjang token
│   │   └── tiktok.ts                   # TikTok: tes token, perpanjang token
│   ├── config/
│   │   ├── logger.ts                   # Winston logger
│   │   └── multer.ts                   # Konfigurasi upload (max 10MB)
│   ├── middlewares/
│   │   ├── authenticate.ts             # Verifikasi JWT Bearer token, atau x-api-key dari aplikasi luar
│   │   └── http-logger.ts              # Morgan stream ke Winston
│   ├── router/
│   │   └── indext.ts                   # Agregasi semua route service
│   ├── utils/
│   │   ├── api-response.ts             # sendSuccess, sendCreated, sendPaginated, dll
│   │   ├── app-error.ts                # Custom error class + handler Sequelize
│   │   ├── bcrypt.ts                   # hashPassword, comparePassword
│   │   ├── encryption.ts               # encrypt, decrypt, safeDecrypt (AES-256-GCM)
│   │   ├── jwt.ts                      # signToken, verifyToken, generateTokenPair
│   │   └── query-filter.ts             # Parser filter/sort dari query string
│   └── services/
│       ├── users/                      # Register, login, profil, karyawan
│       ├── password-resets/            # Lupa password: kode OTP lewat email
│       ├── documents/                  # Upload file (tableName: files)
│       ├── flex-params/                # Master data: kategori, menu, role, metode bayar
│       ├── company/                    # Perusahaan + company_code (kode nomor dokumen)
│       ├── dashboard/                  # Angka Dashboard + insight AI (tanpa tabel sendiri)
│       ├── role-menu-permissions/      # Akses menu per role
│       ├── payment-methods/            # Metode bayar aktif per owner (Tunai/QRIS/VA/E-Wallet)
│       ├── payment-gateway/            # Credential Midtrans (terenkripsi, Owner only)
│       ├── transactions/               # Transaksi penjualan: Kasir (Tunai; QRIS, VA, dan e-wallet lewat Midtrans) + riwayatnya
│       ├── transaction-items/          # Produk di setiap transaksi
│       ├── products/                   # Produk + foto + relasi promo
│       ├── inventory/                  # Stok masuk (belanja)
│       ├── inventory-items/            # Penghubung inventory dan produk + takarannya
│       ├── productions/                # Produksi: bahan dari Inventory menjadi stok produk
│       ├── material-uses/              # Bahan yang terpakai per produksi, transaksi, dan DO
│       ├── promos/                     # Promo + produk yang dikenai promo
│       ├── customer-menu/              # Menu cabang untuk pelanggan dari QR code (tanpa login, tanpa tabel sendiri)
│       ├── customer-orders/            # Pesanan pelanggan dari menu QR dan invoice-nya (tanpa login); disimpan di transactions
│       ├── shops/                      # Toko online partai satu usaha (tanpa login, tanpa tabel sendiri)
│       ├── suppliers/                  # Supplier (pemasok), disimpan di tabel companies
│       ├── return-orders/              # Return penjualan: usulan, persetujuan customer, dokumen resmi, barang pengganti atau uang kembali
│       ├── purchase-orders/            # Purchase Order (PO) ke supplier: terima barang ke stok, bayar, PDF
│       ├── bonus-shares/              # Bonus dan potongan dari PO yang dibagikan ke SO, atau disimpan untuk customer
│       ├── purchase-returns/           # Return ke supplier dari PO, memakai tabel return_orders
│       ├── trade-promos/               # Promo & bonus partai (menu Debit & Credit Note): Surat Promo, persetujuan supplier, potongan di SO, laporan
│       ├── trade-promo-usages/         # SO yang memakai promo dan yang bisa diklaim
│       ├── supplier-agreements/        # Kesepakatan harga dan biaya dengan supplier, disetujui lewat link
│       ├── agreements/                 # Daftar gabungan promo, bonus, harga, dan biaya (tanpa tabel sendiri)
│       ├── credit-notes/               # Potongan untuk customer (harga kemahalan, potongan menyusul, biaya): persetujuan, saldo, transfer
│       ├── debit-notes/                # Tagihan ke supplier (promo, bonus, salah harga, biaya): persetujuan, penggantian, lunas. Aturan per tipe di sources/
│       ├── debit-note-items/           # Barang di debit note salah harga, dan pembetulan harga beli stoknya
│       ├── debit-note-payments/        # Penggantian yang dikirim supplier: transfer, potong tagihan, atau barang
│       ├── sales-orders/               # Sales Order (SO) dari toko online atau dibuat admin: sisi pembeli, supplier, dan tagihan publik
│       ├── payment-terms/              # Cara bayar Lunas, DP, Tempo yang dipakai SO dan PO, dan pengingat jatuh temponya
│       ├── customer-credits/           # Batas hutang customer dan penahanan DO kalau ada tagihan telat
│       ├── debts/                      # Menu Hutang Piutang (tanpa tabel sendiri)
│       ├── sales-order-items/          # Produk di setiap SO
│       ├── whatsapp/                  # Nomor WhatsApp usaha dan struk PDF otomatis (tanpa tabel; sambungannya di container whatsapp)
│       ├── naming-series/              # Generator nomor dokumen / SKU
│       ├── feedbacks/                  # Bantuan & Masukan: laporan bug/saran dari pengguna
│       ├── feedback-status-histories/  # Riwayat perubahan status laporan
│       ├── feedback-responses/         # Tanggapan tim Luma atas laporan
│       ├── copy-jobs/                  # Salin produk dan kategori ke cabang lain di latar belakang
│       ├── notifications/              # Notifikasi di tombol lonceng, semua jenis di satu tabel
│       ├── ai-connector/               # AI Connect: akun AI (Gemini) milik middleware, login + proxy layar login
│       ├── mcp-connections/            # Luma MCP: AI milik Owner membaca dan mengubah data usahanya (x-api-key + login OAuth)
│       ├── sandbox/                    # Salinan sebagian usaha untuk key uji coba API integrasi
│       ├── api-keys/                   # API integrasi: x-api-key untuk aplikasi luar (tabelnya mcp_connections)
│       └── marketing-social-accounts/  # Pemasaran: akun IG/FB/TikTok tempat konten ditayangkan
├── logs/                               # Output log (dibuat otomatis)
├── files/                              # File upload (dibuat otomatis)
├── .env / .env.example
├── package.json
└── tsconfig.json
```

Tiap service mengikuti pola berlapis yang sama:

```
model.ts       → definisi tabel + asosiasi (static associate)
repository.ts  → query ke database
service.ts     → business logic & validasi
controller.ts  → handler HTTP, kelola transaksi
route.ts       → definisi endpoint
types.ts       → tipe input
```

## Environment Variables

Salin `.env.example` ke `.env` lalu sesuaikan.

```env
# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=luma
DB_USER=postgres
DB_PASSWORD=your_password

# Upload
PATH_FILE_UPLOAD=files

# JWT
JWT_SECRET=your_jwt_secret_key_here
JWT_EXPIRES_IN=15m
JWT_REFRESH_SECRET=your_jwt_refresh_secret_key_here
JWT_REFRESH_EXPIRES_IN=7d

# Server
PORT=4000
BASE_URL=http://localhost:4000
NODE_ENV=development

# Enkripsi credential payment gateway (hex 64 karakter)
# generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
ENCRYPTION_KEY=


# Email pengirim kode Lupa Password (Gmail)
SMTP_USER=                                  # alamat Gmail
SMTP_PASSWORD=                              # Sandi aplikasi Google, bukan password akunnya

# Luma AI (Middleware AI)
MIDDLEWARE_BASE_URL=http://localhost:4100   # tanpa /v1 atau /api
NINEROUTER_URL=                             # alamat 9Router untuk chat, mis. https://host/v1
NINEROUTER_KEY=
NINEROUTER_MODEL=
MIDDLEWARE_TIMEOUT_MS=180000
```

Catatan penting:

- **`BASE_URL`** dipakai membentuk `file_url` saat upload. Di production ganti dengan domain server.
- **`ENCRYPTION_KEY`** wajib diisi — tanpa ini endpoint payment-gateway error. Kalau kunci ini hilang/berganti, credential yang sudah tersimpan tidak bisa didekripsi lagi. Pakai kunci berbeda untuk production.
- **Mode Midtrans** (Sandbox atau Production) dipilih tiap Owner di menu Metode Pembayaran, bukan lewat env. `MIDTRANS_BASE_URL` di server lama hanya dibaca migration `20270107000000-midtrans-sandbox`; sesudah itu boleh dihapus.

## Database & Migration

Struktur tabel dikelola lewat **migration**, bukan sync otomatis.

```bash
npm run migrate          # jalankan migration yang belum jalan
npm run migrate:down     # batalkan 1 migration terakhir
npm run migrate:status   # lihat mana yang sudah & belum jalan
```

Riwayat migration disimpan di tabel `migrations_meta`, jadi file yang sama tidak pernah jalan dua kali.

### Auto-sync di development

Saat `NODE_ENV=development`, server menjalankan `sequelize.sync({ alter: true })` otomatis — ubah model, restart, tabel ikut berubah. Praktis untuk coding lokal.

Di luar development, auto-sync **dimatikan**. Alasannya:

- `alter` bisa menghapus kolom yang hilang dari model → data hilang permanen
- kalau `alter` gagal, server ikut mati (API down, bukan cuma skema gagal)
- tidak ada jejak perubahan dan tidak bisa di-rollback

Paksa on/off lewat `DB_SYNC_ALTER=true|false` (menimpa `NODE_ENV`). Jangan `true` di production.

### Membuat migration baru

Buat file di `migrations/` dengan awalan timestamp agar urut:

```ts
// migrations/20261020120000-add-kolom-baru.ts
import type { Migration } from '../src/databases/migrator';

export const up: Migration = async ({ context }) => {
  await context.queryInterface.addColumn('products', 'kolom_baru', {
    type: DataTypes.STRING,
    allowNull: true,
  });
};

export const down: Migration = async ({ context }) => {
  await context.queryInterface.removeColumn('products', 'kolom_baru');
};
```

Perubahan model di lokal ditangani auto-sync, **tapi tidak sampai ke production** kalau migration-nya tidak ditulis.

### Asosiasi antar model

Relasi dideklarasikan lewat `static associate()` di model masing-masing, dipanggil loader setelah semua model termuat (menghindari circular import):

```ts
class Promo extends Model {
  static associate(models: Record<string, any>): void {
    Promo.hasMany(models['Product'], {
      foreignKey: 'promo_id',
      as: 'products',
      constraints: false,   // FK dikelola lewat migration, bukan sync
    });
  }
}
```

## Menjalankan Aplikasi

```bash
npm run dev       # development, auto-reload
npm run build     # compile ke dist/
npm start         # jalankan hasil build
```

## Konvensi API

### Format response

Sukses:

```json
{ "status": "success", "message": "...", "data": { } }
```

Dengan pagination:

```json
{
  "status": "success",
  "message": "...",
  "data": [],
  "meta": { "page": 1, "limit": 10, "total": 25, "total_pages": 3 }
}
```

Gagal:

```json
{
  "status": "fail",
  "message": "Validasi gagal",
  "errors": [{ "field": "name", "message": "Nama wajib diisi" }]
}
```

### Pagination, filter, sort

```bash
?page=1&limit=10                  # default page=1, limit=10, max 100
?sort=created_at&order=desc       # order: asc | desc
?search=kopi                      # tersedia di products & promos
```

Filter berupa **JSON array**:

```bash
curl --get http://localhost:4000/api/products \
  -H "Authorization: Bearer TOKEN" \
  --data-urlencode 'filter=[{"key":"active","operator":"equal","value":true}]'
```

Operator: `equal`, `notEqual`, `like`, `in`, `gt`, `gte`, `lt`, `lte`.

### Multi-tenant

`owner_id` **tidak pernah dikirim client** — selalu diturunkan dari token:

- requester ber-role `Owner` → `owner_id` = `user_id` dirinya sendiri
- requester lain (staff/HRD) → `owner_id` = `header_id` miliknya

Semua listing otomatis tersaring per owner. Mengakses data milik owner lain dibalas **404**, bukan 403, supaya id orang lain tidak bisa ditebak.

### Auth

```
Authorization: Bearer <access_token>
```

Access token berlaku 15 menit. Kalau expired, pakai refresh token untuk mendapat access token baru.

## Endpoint

### Users — `/api/users`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/register` | - | Registrasi user baru |
| POST | `/login` | - | Login, return access + refresh token |
| POST | `/refresh-token` | - | Perbarui access token |
| GET | `/profile` | Bearer | Profil user yang login |
| PUT | `/profile` | Bearer | Update profil, opsional foto |
| POST | `/` | Bearer | Tambah karyawan |
| GET | `/:id` | Bearer | Detail karyawan |
| DELETE | `/:id` | Bearer | Hapus karyawan |

### Lupa password — `/api/password-resets`
| Method | URL | Auth | Body | Keterangan |
|--------|-----|------|------|-----------|
| POST | `/` | - | `email` | Kirim kode 6 angka ke email. Berlaku 10 menit, jeda 60 detik, maksimal 10 kode per 24 jam (429 + `Retry-After`) |
| POST | `/verify` | - | `email`, `code` | Cek kode tanpa memakainya. Setelah 5 kali salah harus minta kode baru |
| POST | `/confirm` | - | `email`, `code`, `password` | Ganti password. Kodenya hangus dan refresh token lama ditolak |

Kode disimpan sebagai hash di `password_resets`. Email dikirim `src/clients/mail.ts` lewat SMTP; tanpa `SMTP_USER` dan `SMTP_PASSWORD` balasannya 503. Tampilan emailnya di `src/services/password-resets/email.ts`. Di server, keduanya diisi dari secret GitHub (lihat `deploy/README.md`).

### Documents — `/api/documents`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/upload` | Bearer | Upload 1 file |
| POST | `/bulk-upload` | Bearer | Upload banyak file |
| POST | `/bulk-upsert` | Bearer | Ada id → update, tidak ada → create |
| PUT | `/bulk-update` | Bearer | Update banyak dokumen |
| GET | `/:id` | Bearer | Detail dokumen |
| PUT | `/:id` | Bearer | Update dokumen |
| DELETE | `/:id` | Bearer | Hapus dokumen (soft delete) |

File hasil upload dapat diakses di `{BASE_URL}/files/<nama-file>`.

### Flex Params — `/api/flex-params`

Master data serbaguna, dibedakan lewat `type_param`: `CATEGORY_OWNER`, `MENU_APP_LUMA`, `ROLE_OWNER`, `PAYMENT_METHODS`, `UNIT`, `TRANSACTION_SOURCE`, `VA_BANK`, `EWALLET`, `BUSINESS_TYPE`. Baris tanpa `owner_id` milik Luma dan dipakai semua usaha; menambah atau mengubahnya lewat migration.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Buat flex param, opsional foto |
| POST | `/bulk` | Bearer | Buat banyak sekaligus |
| POST | `/categories/copy` | Bearer | Salin kategori produk ke cabang lain |
| GET | `/` | Bearer | List semua |
| GET | `/type/:type_param` | Bearer | List by type |
| GET | `/header/:header_id` | Bearer | List by header id |
| GET | `/:id` | Bearer | Detail |
| PUT | `/:id` | Bearer | Update, opsional ganti foto |
| DELETE | `/:id` | Bearer | Hapus + hapus foto |

Yang berakhiran `_OWNER` milik satu usaha: hanya terlihat dan bisa diubah di usaha itu. Selain itu master bersama: semua usaha bisa membacanya, dan mengubahnya hanya lewat migration atau database (tulis → 403).

`POST /categories/copy` menerima `from_company_id`, `company_ids` (cabang tujuan), `category_ids` (kosongkan untuk semua), dan `update_existing`. Salinan menyimpan id kategori asal di `source_param_id`, dengan aturan yang sama seperti salin produk: yang sudah ada dilewati, atau dengan `update_existing: true` disamakan nama, deskripsi, dan ikonnya; status aktifnya tetap. Berjalan di latar belakang, lihat [Salinan](#salinan--apicopy-jobs). Mengganti nama kategori ikut mengganti `products.category` milik produknya.

`UNIT` = master satuan (kg, gram, liter, ...), berlaku untuk semua usaha:

- Satuan turunan menunjuk satuan dasarnya lewat `header_id`, dan `conversion` menyimpan aturannya: 1 satuan ini = `conversion` × satuan dasar (gram → `0.001` kg)
- Hanya bisa dibaca lewat API (tulis → 403). Menambah satuan baru lewat migration

`VA_BANK` = bank Virtual Account yang didukung Midtrans, berlaku untuk semua usaha:

- `value_param` = kode bank (`BCA`, `MANDIRI`, ...), `description` = nama bank, `photo_url` = logo dari `assets/banks` (`{BASE_URL}/assets/banks/<kode>.png`)
- Hanya bisa dibaca lewat API (tulis → 403). Menambah bank baru lewat migration

`EWALLET` = e-wallet yang didukung Midtrans (`GOPAY`, `SHOPEEPAY`, `OVO`, `DANA`), aturannya sama dengan `VA_BANK`; logonya di `assets/ewallets`

### Company — `/api/companies`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Buat company, `company_code` digenerate otomatis |
| GET | `/` | Bearer | List company |
| GET | `/:id` | Bearer | Detail |
| PUT | `/:id` | Bearer | Update (hanya owner pemilik) |
| DELETE | `/:id` | Bearer | Hapus (soft delete) |

`company_code` = 4 karakter acak (A–Z/0–9, tanpa I/O/0/1) dan dijamin unik. Dipakai sebagai bagian nomor dokumen.

### Cabang — `/api/cabangs`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer, Owner | Buat cabang, boleh sekaligus akun pengelolanya |
| GET | `/` | Bearer | List pusat dan cabang yang boleh dibuka |
| GET | `/today-totals` | Bearer, menu Cabang | Penjualan, transaksi, dan pengeluaran hari ini tiap cabang |
| GET | `/:id` | Bearer, menu Cabang | Detail |
| GET | `/:id/summary` | Bearer, menu Cabang | Angka hari ini, arus kas bulan berjalan, stok menipis, dan aktivitas terbaru |
| PUT | `/:id` | Bearer, Owner | Update |
| DELETE | `/:id` | Bearer, Owner | Hapus (soft delete) |

- Penjualan hanya menghitung transaksi Lunas menurut waktu lunasnya, termasuk pajak. Pengeluaran hanya yang Selesai, menurut tanggalnya. Hari dan bulan memakai WIB
- `low_stock` = produk aktif dengan stok 10 atau kurang (tanpa yang `made_to_order`): `count` semuanya, `items` lima yang paling sedikit
- `business_type_id` = jenis usaha cabang, menunjuk flex_params `BUSINESS_TYPE`: `Layanan & Penjualan` (bawaan), `Supply Chain`, atau `Keduanya`. Boleh dikirim saat membuat atau mengubah pusat dan cabang, dan bisa dipakai di `filter`. Cabang `Supply Chain` tidak menerima penjualan Kasir dan menu QR-nya kosong; data produknya tidak berubah, jadi kembali seperti semula saat jenisnya diganti
- Jenis usaha tidak bisa diganti ke yang tanpa menu Supply Chain selama masih ada SO, PO, atau Return yang berjalan (409)

### Dashboard — `/api/dashboard`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer, menu Cabang | Angka satu periode dibanding periode sebelumnya, grafik, jam ramai, produk, stok menipis, aktivitas |
| GET | `/insight` | Bearer, menu Cabang | Insight, rekomendasi, dan saran Peluang Bisnis yang ditulis AI dari angka itu |
| GET | `/products` | Bearer, menu Cabang | Produk terjual + pagination, `search`, `category`, `sort` (rank, sold, revenue, growth), `order` |
| GET | `/products/:id` | Bearer, menu Cabang | Penjualan satu produk sepanjang periode dan per jam |
| GET | `/activities` | Bearer, menu Cabang | Penjualan, pengeluaran, stok masuk + pagination, `search`, `type` (sale, expense, stock_in) |
| GET | `/supply` | Bearer, menu Cabang | Tab Supply Chain: `tasks` (yang perlu ditindak), `payables`, `purchases`, `debit_notes`, `cash` (tagihan per jatuh tempo), dan `sales` (piutang, SO per tahap, penjualan SO lunas, customer terbesar) |

- `period`: `today`, `7d` (default), `30d`, `3m`, `6m`, `year`, atau `custom` dengan `start_date` dan `end_date` (paling panjang 366 hari). `company_id` kosong = semua cabang yang boleh dibuka
- Hanya transaksi Lunas menurut waktu lunasnya (WIB). `totals.sales` termasuk pajak; laba dan angka produk sebelum pajak. Laba = harga jual dikurangi harga modal, belum dikurangi biaya lain
- DP dan pelunasan Sales Order baru dihitung penjualan saat lunas. `unpaid_goods` = barang yang sudah keluar tetapi belum dibayar (keadaan sekarang), `forfeited_deposits` = DP hangus di periode itu
- Hari ini belum selesai, jadi pembandingnya berhenti di jam yang sama. `growth_percent` null bila pembandingnya kosong
- Angka periode lebih dari 31 hari disimpan di memori 5 menit, jadi transaksi terbaru bisa baru terlihat di sana setelah itu. Periode yang lebih pendek, stok menipis, dan aktivitas selalu dihitung baru
- `/supply` adalah keadaan per hari ini, sama dengan menu Hutang Piutang, Sales Order, dan Purchase Order. Hanya `sales.totals` dan `sales.top_customers` yang mengikuti `period`, dan angkanya sudah termasuk di `/`, jadi jangan dijumlahkan lagi. `sales` null kalau tidak ada cabang Supply Chain atau Keduanya di cakupannya
- `cash[].key`: `late`, `week` (hari ini sampai 7 hari lagi), `next_week` (8 sampai 14 hari), `later`, `none` (barangnya belum diterima semua, jadi belum ada tanggal). `incoming` = piutang, `outgoing` = hutang
- `tasks[].kind`: `late_receivable`, `late_payable`, `late_purchase` (PO lewat tanggal dibutuhkan), `stock_short` (SO lunas yang stoknya kurang, sesudah dihitung yang sedang diproduksi), `due_payable`, `check_transfer`, `check_receipt` (foto surat jalan dari customer), `new_order`, `missing_proof` (DO di jalan sejak sebelum hari ini), `check_debit_note` (hanya cabang Supply Chain atau Keduanya). Yang paling mendesak di atas, dan yang menunya tidak dimiliki peminta tidak ikut
- `/insight` dijawab `processing` sampai AI selesai, jadi tanyakan berkala. Hasilnya disimpan di memori: sekali sehari per cabang dan periode (periode hari ini tiap 3 jam). `failed` membawa `message` dan, bila AI-nya yang bermasalah, `code` (lihat Chat AI); dicoba lagi sendiri setelah satu jam, atau langsung dengan `?retry=true`

### Role Menu Permissions — `/api/role-menu-permissions`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Buat role + akses menunya |
| GET | `/` | Bearer | List role beserta menunya |
| GET | `/detail?role_name=` | Bearer | Detail akses satu role |
| PUT | `/:flex_param_role_id` | Bearer | Sync menu — menu di luar daftar dihapus |
| DELETE | `/:flex_param_role_id` | Bearer | Hapus role + semua akses menunya |

### Payment Methods — `/api/payment-methods`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Aktifkan metode bayar untuk owner |
| GET | `/` | Bearer | List metode bayar |
| GET | `/:id` | Bearer | Detail |
| PUT | `/:id` | Bearer | Toggle aktif/non-aktif (`{ "active": true }`) |
| DELETE | `/:id` | Bearer | Hapus (soft delete) |

Aturannya:

- **Tunai** bebas diaktifkan/dimatikan, tidak butuh payment gateway
- **Selain Tunai** (QRIS, Virtual Account) hanya bisa diaktifkan kalau Midtrans sudah terhubung **dan** aktif. `payment_gateway_id` terisi otomatis saat pertama kali diaktifkan
- Menonaktifkan selalu boleh, tanpa syarat
- 1 owner hanya boleh punya 1 baris per jenis metode

### Payment Gateway — `/api/payment-gateway`

Credential Midtrans. **Hanya role `Owner`** — role lain dibalas 403.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Owner | Hubungkan Midtrans untuk satu `environment`: `sandbox` atau `production` (bawaan). 409 kalau mode itu sudah terhubung |
| GET | `/` | Owner | Credential yang sedang dipakai, dan semua mode yang terhubung di `gateways` |
| PUT | `/` | Owner | Update credential mode `environment` (bawaannya yang sedang dipakai) |
| PUT | `/active` | Owner | Pilih mode untuk pembayaran baru `{ "environment": "sandbox" }` |
| DELETE | `/?environment=` | Owner | Putus koneksi satu mode (bawaannya yang sedang dipakai) |

Tanpa `:id` — 1 owner punya 1 credential per mode, resource-nya diturunkan dari token.

Perilaku:

- `merchant_id`, `client_key`, `server_key` disimpan **terenkripsi** (AES-256-GCM)
- Sebelum disimpan, `server_key` **diuji ke API Midtrans** sesuai modenya. Ditolak → 400, tidak ada yang tersimpan
- Mode pertama yang dihubungkan langsung dipakai (`is_active`). Mode kedua hanya disimpan sampai dipilih lewat `/active`
- Pembayaran yang dibuat di Sandbox bertanda `is_test`: tampil di riwayat, tetapi tidak memotong stok, tidak mengirim notifikasi, dan tidak dihitung di ringkasan, Dashboard, maupun analitik. Tunai selalu asli, apa pun modenya
- `server_key` di response ter-mask (`••••xyZ`). Pakai `?reveal=true` untuk nilai utuh
- `GET` saat belum terhubung mengembalikan **200** dengan `is_connected: false` (bukan 404), supaya UI bisa menampilkan status

### Transaksi — `/api/transactions`

Butuh menu `Kasir`; membaca dan mengecek pembayaran juga boleh dengan menu `Riwayat Transaksi`.

| Method | URL | Keterangan |
|--------|-----|-----------|
| POST | `/` | Buat transaksi `{ company_id, payment_method: "TUNAI" \| "QRIS" \| "VA" \| "E-WALLET", bank, ewallet, phone, cash_received, shift_id, total, items: [{ product_id, quantity }] }`. Balasannya `transaction`, untuk QRIS juga `qris` (`qr_url`, `expires_at`), dan untuk VA juga `va` (`bank`, `va_number`, `biller_code`, `expires_at`), untuk E-WALLET juga `ewallet` (`provider`, `pay_url`, `qr_url`, `expires_at`) |
| GET | `/` | List + ringkasan. `search`, `payment_method`, `source`, `start_date` & `end_date` (maksimal 90 hari), `filter`, `sort` |
| GET | `/:id` | Detail |
| GET | `/:id/materials` | Bahan yang terpakai `[{ name, unit, quantity, remaining }]`, `remaining` = sisanya sekarang di Inventory. Butuh menu `Inventory` juga |
| POST | `/:id/check-payment` | Cocokkan QRIS, VA, atau e-wallet yang belum lunas dengan Midtrans |
| POST | `/:id/receipt` | Kirim struk PDF ke WhatsApp pembeli dari nomor usahanya `{ phone }`. Hanya transaksi lunas; 409 kalau WhatsApp usaha belum terhubung, 429 kalau lebih dari 20 struk per menit. Nomornya tidak disimpan |
| POST | `/:id/midtrans-callback` | Dipanggil Midtrans (tanpa login) tiap status pembayaran berubah. Isinya tidak dipercaya: statusnya dibaca ulang dari Midtrans |
| POST | `/:id/cancel-payment` | Tutup QR, nomor VA, atau tagihan e-wallet yang belum dibayar. Balasannya bisa `paid` kalau pelanggan sudah telanjur membayar |
| GET | `/customer-orders` | Pesanan dari menu QR. `order_state=open` (lunas dan belum dikirim, urut jam lunas dari yang paling lama) atau `done` (sudah dikirim atau di-refund, terbaru dulu), `company_id`, `search`. Butuh menu `Order Customer` |
| POST | `/:id/delivery` | Tandai pesanan menu QR sudah dikirim `{ delivered: true }`, atau kembalikan ke antrean dengan `false`. Mengisi `delivered_at`. Butuh menu `Order Customer` |
| POST | `/:id/refund` | Batalkan transaksi yang sudah lunas `{ reason, is_made, is_sellable }`. `is_made` wajib kalau ada item `made_to_order`: `false` = belum dibuat, jadi bahannya kembali. Butuh menu `Riwayat Transaksi`, tidak cukup menu `Kasir`. `is_sellable: false` = barangnya tidak bisa dijual lagi, jadi stoknya tidak kembali (`refund_restocked`) |

- Pajak = `tax_rate` cabangnya (persen, default 0), diatur Owner lewat `PUT /api/cabangs/:id`. Tarifnya disalin ke transaksi, jadi struk lama tidak berubah
- `cash_received` khusus TUNAI dan boleh kosong; kalau diisi harus bulat dan tidak kurang dari `total`. Kembalian = `cash_received` - `total`
- `refund` mengubah status menjadi `refunded`, mengembalikan stok produk, mencatat `refunded_by`, `refunded_at`, dan alasannya di `status_note`, lalu mengirim notifikasi. Uangnya dikembalikan kasir sendiri; pembayaran Midtrans tidak ditarik otomatis. Untuk Sales Order hanya pembayaran ganda atau yang SO-nya sudah batal; selain itu 409, karena uang SO dikembalikan lewat Return
- Ringkasan di `GET /`: `total_sales` = nilai transaksi lunas (termasuk yang batal lewat Return, `return_order_id`), `total_returned` = uang yang dikembalikan lewat Return pada rentang tanggal itu. `total_returned` 0 kalau daftarnya disaring menurut metode, asal, pencarian, atau isian lain, karena return tidak punya isian itu
- Harga, promo, pajak, dan stok dihitung server. `total` hanya untuk memastikan kasir melihat angka yang sama (beda → 409)
- Tunai langsung `paid`. QRIS, VA, dan e-wallet `pending` sejak dibuat, lalu `paid` atau `cancelled` mengikuti Midtrans. Midtrans memanggil callback di alamat publik backend (`PUBLIC_BASE_URL`, `OAUTH_REDIRECT_BASE_URL`, atau `BASE_URL`; harus HTTPS), dikirim bersama tiap permintaan pembayaran jadi tidak perlu diatur di dashboard Midtrans. Sebagai cadangan, worker mengecek yang masih `pending` tiap menit (sampai 2 hari), jadi tetap selesai walaupun layar Kasir ditutup
- Stok produk berkurang bersamaan dengan status `paid`. Stok bahan (inventories) belum disentuh
- `bank` khusus VA: `bca` (minimal Rp10.000), `bni`, `bri`, `mandiri`, `permata`, `cimb`. Nomornya berlaku 1 jam. Mandiri memakai Bill Payment, jadi pelanggan juga mengisi `biller_code`. Baris flex_params-nya boleh bernama `VA` atau `Virtual Account`
- `ewallet` khusus E-WALLET: `gopay`, `shopeepay`, `ovo`. `pay_url` membuka aplikasinya di HP pelanggan; GoPay juga memberi `qr_url`. OVO wajib mengirim `phone`, tagihannya muncul di aplikasi OVO dan hanya berlaku 65 detik. DANA belum bisa: Midtrans hanya menyediakannya lewat Snap atau BI-SNAP
- `payment_proof` = bukti dari Midtrans: ID transaksi, nomor referensi, penerbit, dan waktu lunas
- Asal transaksi (`source_id`) menunjuk flex_params `TRANSACTION_SOURCE`: `LUMA` (Kasir) atau `QR MENU` (pesanan pelanggan). Marketplace ditambahkan lewat migration

### Buka & Tutup Kasir — `/api/cashier-shifts`

| Method | URL | Menu | Keterangan |
|--------|-----|------|-----------|
| GET | `/current?company_id=` | Kasir | Shift milik sendiri yang masih buka, atau `null`. Sengaja tanpa hitungan laci |
| POST | `/` | Kasir | Buka kasir `{ company_id, opening_cash }`. Satu kasir satu shift yang buka per cabang (409) |
| POST | `/:id/close` | Kasir (milik sendiri) atau Riwayat Transaksi | Tutup kasir `{ closing_cash, note }`. Balasannya laporan selisih |
| GET | `/` | Riwayat Transaksi | Daftar shift beserta laporannya, `company_id` + pagination |
| GET | `/:id` | Riwayat Transaksi | Satu shift beserta laporannya |

- `expected_cash` = modal + `cash_sales` - `cash_refunds`; `difference` = uang yang dihitung - `expected_cash` (negatif = kurang). QRIS hanya sebagai keterangan di `non_cash_sales`
- Layar Kasir mengirim `shift_id` saat menjual. Transaksi tanpa `shift_id` (mis. dari API integrasi) tidak masuk hitungan laci
- Uang transaksi yang dibatalkan keluar dari shift asalnya kalau masih buka, lalu shift yang membatalkan, lalu shift yang terakhir dibuka di cabang itu
- Tidak bisa dibuka dengan x-api-key

### Products — `/api/products`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Buat produk (multipart, field foto: `photo`) |
| POST | `/copy` | Bearer | Salin produk ke cabang lain, berjalan di latar belakang |
| GET | `/` | Bearer | List + pagination/filter/sort/search |
| GET | `/:id` | Bearer | Detail |
| GET | `/auto-costs?company_id=` | Bearer, menu Produk | Produk yang belum dipilih cara hitung modalnya dan sudah bisa dihitung dari bahan: `cost_price` (sekarang) dan `new_cost` |
| POST | `/auto-costs` | Bearer, menu Produk | Modal produk ini mulai dihitung dari bahan `{ company_id, product_ids }` |
| GET | `/:id/sales-analytics` | Bearer, menu Produk | Penjualan 30 hari terakhir dibanding 30 hari sebelumnya |
| PUT | `/:id` | Bearer | Update (multipart) |
| DELETE | `/:id` | Bearer | Hapus (soft delete) |

- Produk, promo, dan kategori (`CATEGORY_OWNER`) milik satu cabang lewat `company_id`: diisi saat dibuat (default Pusat), tidak bisa diubah. Ambil data satu cabang dengan filter `company_id`. Nama hanya perlu unik di cabangnya, dan kategori, promo, serta stok masuk hanya bisa memakai data dari cabang yang sama
- `POST /copy` menerima `from_company_id`, `company_ids` (cabang tujuan), `product_ids` (kosongkan untuk semua produk cabang asal), `update_existing`, dan `update_price`. Produk baru menyalin semuanya termasuk harga dan stok. Foto digandakan, promo tidak ikut. Kategori dicocokkan dari kategori asalnya lalu namanya; produk yang kategorinya belum ada di cabang tujuan dilewati, jadi salin kategorinya dulu lewat `POST /flex-params/categories/copy`. Salinan menyimpan id produk asal di `source_product_id` (salinan dari salinan tetap menunjuk produk paling awal). Produk yang asalnya atau namanya sudah ada di cabang tujuan dilewati, atau dengan `update_existing: true` disamakan dengan asalnya: nama, kategori, satuan, deskripsi, dan foto; harganya hanya bila `update_price: true`, sedangkan stok dan status aktifnya selalu tetap. Berjalan di latar belakang, lihat [Salinan](#salinan--apicopy-jobs). Semuanya dalam satu transaksi database: satu error membatalkan seluruh salinan. Maksimal 1.000 salinan sekali kirim
- `bulk_price` (harga partai), `min_order`, dan `lead_time_days` (lama pengerjaan, hari) untuk pesanan usaha lain; boleh kosong, dan yang tidak dikirim saat update tidak berubah. Produk tanpa `sell_price` hanya dijual partai: tidak ada di menu QR, ditolak di Kasir, dan tidak masuk stok menipis
- `pack_unit` dan `pack_size` = satuan besarnya (karton isi 24), dan `pack_price` = harga partai per satuan besar. Stok, takaran, Kasir, dan `min_order` tetap per `unit`. `bulk_price` kosong dengan `pack_price` terisi = dijual per satuan besar saja. `pack_unit` yang dikosongkan ikut menghapus isi dan harganya
- `sku` digenerate otomatis lewat naming-series
- Response list membawa `total_active` dan `total_inactive`
- `?search=` mencari di `name` dan `sku`, tidak peduli huruf besar/kecil
- `sales-analytics` hanya menghitung transaksi Lunas, uangnya sebelum pajak. `average_per_weekday` = rata-rata terjual per hari dari Senin sampai Minggu. `*_growth_percent` null bila 30 hari sebelumnya kosong, `category_rank` null bila belum terjual

- Harga modal (`cost_price`) diketik sendiri, atau dihitung dari bahan kalau `auto_cost` = `true` (yang dikirim di `cost_price` diabaikan). `auto_cost` `null` = belum pernah dipilih, jadi ditawarkan di `GET /auto-costs`. `extra_cost` = biaya lain per 1 produk
  - Dibuat saat dipesan: harga bahan yang akan dipakai berikutnya x takarannya + `extra_cost`. `transaction_items.cost_price` memakai bahan yang benar-benar terambil
  - Diproduksi dulu: biaya bahan dibagi hasil yang jadi + `extra_cost`, lalu dirata-rata dengan stok lama. Harga bahan yang berubah sesudahnya tidak mengubahnya
  - Ada bahan tanpa harga: modal terakhir tetap dipakai, dan nama bahannya ada di `unpriced_materials` (`null` = belum punya bahan)
  - Penjualan yang sudah tercatat tidak berubah, kecuali Sales Order: modalnya disesuaikan saat barangnya dikirim lewat DO
- Mengubah `stock` produk yang punya bahan wajib menyertakan `stock_reason`; hasil produksi dicatat di `/api/productions`
- `made_to_order` baru bisa dinyalakan sesudah stoknya habis dan produksinya selesai. Produk di SO yang berjalan tidak bisa dihapus, hanya dinonaktifkan (409)

### Inventory — `/api/inventories`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/batches` | Bearer | Catat stok masuk (belanja) + produk yang memakainya |
| GET | `/batches` | Bearer | List + pagination/filter/sort/search |
| GET | `/batches/:id` | Bearer | Detail |
| GET | `/batches/similar-orders` | Bearer | PO 60 hari terakhir di `company_id` yang memuat barang bernama `name` (boleh berulang), untuk peringatan sebelum belanja yang sama dicatat dua kali. Sama dengan `/api/purchases/similar-orders` |
| PUT | `/batches/:id` | Bearer | Ubah nama, jumlah, catatan, atau produk & takarannya |
| DELETE | `/batches/:id` | Bearer | Hapus (soft delete) |

```json
{
  "company_id": "<cabang>", "name": "Beras", "unit_id": "<kg>", "stock": 100, "total_cost": 1400000,
  "items": [{ "product_id": "<nasi goreng>", "quantity": 150, "unit_id": "<gram>" }]
}
```

- Satu belanja = satu baris `inventories`. Belanja lagi dengan `name` yang sama jadi baris baru, tidak ditambahkan ke yang lama
- `total_cost` = total di nota (rupiah), boleh kosong. Disimpan sebagai `unit_cost`, harga per 1 satuan stok, untuk menghitung modal produk; tidak masuk Pengeluaran. Barang dari PO memakai harga PO-nya (bonus ikut membagi) dan tidak bisa diubah
- `queue_position` = urutan pemakaian barang bernama sama di cabang yang sama, yang masuk duluan dipakai duluan: `1` sedang dipakai, `2` dst menunggu, `null` habis
- `items` wajib minimal 1 dan setiap produk hanya boleh sekali per stok masuk. Disimpan di `inventory_items` dan bersifat **sync penuh**: produk di luar daftar baru dilepas (soft delete, `deleted_by` terisi). `quantity` = yang terpakai per 1 produk, satuannya boleh beda dari satuan stok selama sejenis
- `remaining_stock` berkurang oleh Produksi, dan oleh penjualan atau DO produk `made_to_order`; yang terlama dibeli dipakai dulu. Pemakaiannya tercatat di `material_uses`
- `po_no` terisi = stok masuk dari barang PO yang datang: nama dan jumlahnya tidak bisa diubah, dan tidak bisa dihapus (409)

### Promos — `/api/promos`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Buat promo + produk yang dikenai |
| GET | `/` | Bearer | List promo beserta produknya |
| GET | `/active` | Bearer | Promo yang sedang aktif & dalam periode, bisa difilter |
| GET | `/:id` | Bearer | Detail |
| PUT | `/:id` | Bearer | Update + sync produk |
| PATCH | `/:id/toggle-active` | Bearer | Nonaktifkan / aktifkan kembali |
| DELETE | `/:id` | Bearer | Hapus (soft delete) |

Tipe diskon (`discount_type`), `discount_value` berbeda artinya:

| Tipe | Arti `discount_value` |
|---|---|
| `percentage` | nilai persen, mis. `20` |
| `fixed` | nominal potongan, mis. `15000` |
| `special_price` | harga tetap, mis. `85000` |

Status (`status`): `Aktif`, `Terjadwal`, `Nonaktif`, `Selesai`.

Aturan:

- `products` **wajib minimal 1** di create maupun update
- Update bersifat **sync penuh** — produk di luar daftar baru akan dilepas dari promo (`promo_id` & `promo_discount` dikosongkan), produknya sendiri tidak dihapus
- `promo_discount` boleh berbeda tiap produk; kalau tidak diisi → `null`
- `start_date` tidak boleh mundur ke belakang, `end_date` tidak boleh sebelum `start_date`
- Promo berstatus `Selesai` tidak bisa diupdate
- Status tidak berpindah sendiri seiring waktu — ditangani worker terpisah

### Menu pelanggan — `/api/customer-menus`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/:company_id` | Tanpa login | Nama, alamat, jam buka, produk aktif, dan `payment_methods` satu cabang. Dibuka dari QR code di menu Cabang |

- `promo` = `{ name, discount_type, discount_value, end_date, start_time, end_time }` untuk label di menu; `null` kalau promonya tidak membuat produknya lebih murah
- `price` sudah dikurangi promo yang sedang berjalan, dihitung sama dengan Kasir; belum termasuk pajak (`branch.tax_rate`)
- Terbuka untuk siapa pun yang punya link-nya: harga modal, jumlah stok (hanya `is_available`), dan data pemilik tidak pernah dikirim

- `shop_id` = toko partai usaha ini (`/shops/:id`), kalau jenis usaha cabangnya `Supply Chain` atau `Keduanya`
- `sells_direct` = `false` untuk cabang `Supply Chain`: tidak ada menu eceran, jadi halamannya langsung membuka toko partai
- `payment_methods` = metode aktif yang lewat Midtrans (`QRIS`, `E-WALLET`, `VA`). Kosong kalau Midtrans belum terhubung; tunai dibayar lewat Kasir

### Pesanan pelanggan — `/api/customer-orders`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Tanpa login | Pesan `{ company_id, customer_name, customer_phone, payment_method: "QRIS" \| "VA" \| "E-WALLET", bank, ewallet, phone, total, items: [{ product_id, quantity }] }`. Balasannya sama dengan `GET` |
| GET | `/:id` | Tanpa login | Status, isi invoice, dan cara membayarnya (`payment`: `qr_url`, `pay_url`, `va_number`, `biller_code`, `expires_at`) |

- Disimpan di `transactions` dengan asal `QR MENU`, `customer_name`, dan `customer_phone`. Harga, stok, pembayaran, dan callback-nya memakai aturan Transaksi
- `phone` khusus OVO kalau nomornya berbeda dari `customer_phone`
- Id-nya acak dan menjadi link bukti pesanan. Nomor HP disamarkan, dan transaksi Kasir tidak bisa dibuka dari sini
- Maksimal 5 pesanan per menit per nomor HP dan 60 per cabang (429)
- Begitu lunas, struk PDF (`transactions/receipt.ts`) dikirim ke WhatsApp pelanggan kalau nomor usahanya terhubung. Hasilnya di `transactions.invoice_sent_at` dan `invoice_error`

### Toko online — `/api/shops`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/:id` | Tanpa login | Nama usaha, cabang berjenis `Supply Chain` atau `Keduanya`, dan produk aktif yang punya `bulk_price` di cabang itu. `id` = company Pusat |
| POST | `/:id/promos` | Tanpa login | Menghitung promo untuk isi keranjang `{ items: [{ product_id, quantity, packs, pack_size }] }`, satu baris per cabang: `name`, `benefit`, `discount`, `free`, `missing` (kurang berapa lagi), `is_limited` (sisa limitnya kurang), `has_others`. Tidak menyimpan apa pun |

- 404 kalau tidak ada cabang yang menerima pesanan partai
- `products[].promo` = label promo Sales Order (`trade-promos`) yang berlaku untuk semua customer dan limitnya masih ada. Promo untuk customer tertentu tidak ditampilkan; admin memasangnya lewat Sales Order. Nama supplier tidak pernah dikirim
- `branches[].sells_direct` = cabang itu juga punya menu eceran di `/customer-menus/:company_id`
- Harga modal, jumlah stok, dan data pemilik tidak pernah dikirim

### Pesanan pembeli — `/api/buyer-orders`
Untuk semua akun yang login. Pembeli baru mendaftar lewat `/users/register` dengan `role: "Pembeli"` (tanpa `username`), disimpan di `users` dengan `type_user` `pembeli` dan tidak punya akses menu.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Pesan `{ shop_id, buyer_name, contact_name, contact_phone, address, customer_po_no, note, total, items: [{ product_id, quantity, packs, pack_size }] }`. Menjadi satu SO per cabang |
| GET | `/` | Bearer | Pesanan milik akun ini, `status` |
| GET | `/suppliers` | Bearer | Usaha yang pernah dipesan akun ini |
| GET | `/:id` | Bearer | Satu pesanan milik akun ini |

- `quantity` = satuan lepas dan `packs` = satuan besar (`pack_size` = isi yang dilihat pemesan, 409 kalau sudah berubah). Keduanya boleh diisi sekaligus dan menjadi dua baris SO. Semua `quantity` dan `price` di balasan SO, DO, PO, dan Return tetap per satuan kecil; `pack_unit` dan `pack_size` menandai baris yang dibeli per satuan besar
- Harga dan minimal order dibaca dari server; 409 kalau `total` berbeda atau jumlahnya kurang dari `min_order`
- Promonya dipasang otomatis: satu promo per SO, yang paling hemat, dan `total` sudah dikurangi potongannya. Limitnya terpakai sejak pesanan dikirim dan kembali kalau ditolak; supplier baru melihatnya sesudah pesanan diterima
- Maksimal 5 kali pesan per menit per akun (429)

### Supplier — `/api/suppliers`
Butuh menu `Supplier`; membaca juga boleh dengan menu `Purchase Order`. Karyawan hanya melihat supplier cabangnya.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar urut nama. `company_id`, `search` (nama, penanggung jawab, nomor WhatsApp, email, alamat), `active` (`true`/`false`), `page`, `limit` |
| GET | `/:id` | Bearer | Satu supplier |
| POST | `/` | Bearer | `{ company_id, name, contact_name, phone, email, address, bank_name, bank_account_no, bank_account_name, active }`. Semua wajib kecuali `company_id`, `email`, dan `active` |
| PUT | `/:id` | Bearer | Isian yang berubah. Cabangnya tidak bisa diganti |
| DELETE | `/:id` | Bearer | Hapus (soft delete) |

- Disimpan di `companies` dengan `company_type` `supplier`; `header_id` = cabang yang membeli darinya. Model `Company` hanya membaca cabang (`defaultScope`), supplier lewat `Company.scope('supplier')`. SQL langsung ke `companies` wajib menyaring `company_type`
- Nama tidak boleh sama dalam satu cabang
- Nama bank (supplier dan cabang) disimpan dengan huruf kapital
- `active: false` = tidak dipakai lagi; datanya tetap ada dan bisa diaktifkan lagi

### Sales Order — `/api/sales-orders`
Sisi supplier. Butuh menu `Sales Order`, dan karyawan hanya melihat SO cabangnya.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar SO. `status` = `waiting`, `confirmed`, `checking` (bukti transfer perlu dicek), `paid` (yang harus siap duluan di atas), `sent`, `rejected`, `cancelled`, atau `history` (tiga yang terakhir), `company_id`, `search` |
| POST | `/` | Bearer | Buat SO untuk customer tanpa akun `{ company_id, customer_name, customer_phone, address, customer_po_no, note, total, items: [{ product_id, quantity, packs, pack_size }] }`, ditambah cara bayar (lihat di bawah). Langsung `confirmed` |
| GET | `/bonus-shares?company_id=&customer_phone=` | Bearer | Bonus dan potongan PO yang disimpan untuk customer itu dan menunggu SO. Dipakai lewat `bonus_share_ids` di `POST /` |
| GET | `/:id` | Bearer | Detail SO. `bill` = tagihan, sisa, yang ditagih sekarang (`due_now`), dan jadwalnya; `hold` = tagihan telat yang menahan DO-nya. Boleh dengan menu `Hutang Piutang` |
| POST | `/:id/confirm` | Bearer | Terima, dengan cara bayar kalau bukan Lunas, dan `bonus_share_ids` kalau jatah customer dipasang di pesanan ini |
| PUT | `/:id/payment-terms` | Bearer | Ganti cara bayar selama belum ada uang yang masuk. Customer harus menyetujuinya lagi |
| POST | `/:id/allow-shipping` | Owner | Tetap kirim walau customer punya tagihan telat `{ reason }` |
| PUT | `/:id/due-date` | Owner | Beri Waktu `{ due_date, reason }`: hanya bisa mundur, riwayatnya di `due_history`, dan customer dikabari. Boleh dengan menu `Hutang Piutang` |
| POST | `/:id/write-off` | Owner | Tidak Bisa Ditagih `{ reason }`: bukan penjualan, dan batas hutang customer menjadi 0. Boleh dengan menu `Hutang Piutang` |
| POST | `/:id/reject` | Bearer | Tolak `{ reason }` |
| POST | `/:id/transfer/accept` | Bearer | Bukti transfer sesuai `{ amount }`: uang yang benar-benar masuk, bawaannya yang sedang ditagih (DP atau sisanya). Kurang = tercatat di `transfers` dan sisanya ditagih; cukup untuk seluruh tagihan = SO lunas; lebih = SO lunas dan kelebihannya di `refund_due`. 409 kalau tidak ada bukti yang menunggu |
| POST | `/:id/transfer/reject` | Bearer | Bukti tidak sesuai `{ reason }`: customer dikabari dan bisa mengirim bukti baru |
| POST | `/:id/transfer/refund` | Bearer | Kelebihan transfer sudah dikembalikan ke customer (multipart, bukti di field `proof`, maks 5MB) |
| POST | `/:id/cancel` | Bearer | Batalkan yang belum lunas dan belum ada barang yang keluar `{ reason, cancelled_by }`. `cancelled_by` `customer`/`seller` wajib kalau DP sudah masuk: DP hangus (`deposit_forfeited`) hanya kalau customer yang batal dan syaratnya begitu. Pembayaran Midtrans yang terbuka ditutup dulu. Kalau sudah ada transfer yang dicatat, bukti uang kembali wajib di field `proof` (multipart). 409 kalau ada bukti transfer yang belum dicek |
| POST | `/:id/invoice` | Bearer | Kirim ulang invoice PDF ke WhatsApp customer |
| POST | `/:id/deliveries` | Bearer | Buat Delivery Order `{ items: [{ item_id, quantity }], recipient_name, sender_name, address, courier, driver_phone, vehicle_no, shipping_paid_by, shipping_cost }`. `courier` (mis. Grab) diisi kalau lewat jasa angkut: `sender_name` = nama driver, dan surat jalan beserta link unggah foto dikirim ke WhatsApp customer. `shipping_paid_by` `company`/`customer`. Kalau `courier` diisi, semua data driver dan `shipping_paid_by` wajib, `shipping_cost` wajib untuk `company`, dan semuanya terkunci; ada perubahan berarti batalkan dan buat baru. Hanya SO `paid`; `item_id` = id di `items` SO; 409 kalau melebihi sisa yang belum dikirim atau stoknya kurang |
| GET | `/:id/invoice` | Bearer | Invoice PDF sesuai keadaan SO sekarang (belum dibayar atau lunas) |
| GET | `/:id/deliveries/:deliveryId/note` | Bearer | Surat jalan PDF, tanpa harga. Setelah diterima menjadi versi bercap DITERIMA, dengan jumlah yang benar-benar diterima |
| POST | `/:id/deliveries/:deliveryId/receipt` | Bearer | Foto surat jalan yang sudah ditandatangani (multipart, field `photo`; JPG/PNG/WEBP/PDF, maks 10MB). DO menjadi `received`. `items` (teks JSON `[{ item_id, received, returned }]`) dan `reason` diisi kalau yang diterima kurang; tanpa itu semuanya diterima. `returned` = kembali ke gudang dan masih baik, jadi masuk stok lagi |
| POST | `/:id/deliveries/:deliveryId/note/send` | Bearer | Kirim ulang surat jalan dan link-nya ke WhatsApp customer. DO tim sendiri hanya setelah diterima |
| POST | `/:id/deliveries/:deliveryId/receipt/accept` | Bearer | Foto dari customer sesuai: DO `checking` menjadi `received`. `{ items, reason }` seperti di atas |
| POST | `/:id/deliveries/:deliveryId/receipt/reject` | Bearer | Foto tidak sesuai `{ reason }`: kembali ke `shipping`, customer dikabari lewat WhatsApp |
| POST | `/:id/deliveries/:deliveryId/original` | Bearer | Tandai kertas surat jalan asli sudah/belum kembali `{ returned }`. Tidak menahan DO |
| POST | `/:id/deliveries/:deliveryId/cancel` | Bearer | Batalkan DO yang masih `shipping` `{ reason }` (wajib), ditambah `is_made` kalau ada barang `made_to_order` (seperti refund transaksi). DO yang terbit tidak bisa diubah atau dihapus; yang batal tetap tersimpan beserta `cancelled_by` dan `cancel_reason`, dan jumlahnya kembali menjadi sisa SO. `items` (`[{ item_id, returned }]`) diisi kalau ada barang yang tidak kembali; bawaannya semua kembali ke stok |

- Alurnya `waiting` → `confirmed` → `paid` → `sent`; berhenti di `rejected` atau `cancelled`
- Cara bayar: `payment_term` `full` (bawaan), `deposit`, atau `tempo`. `deposit` butuh `deposit_amount` (rupiah), `deposit_refundable` (DP kembali kalau customer batal), dan `balance_due`: sisanya `before_shipping` atau `after_delivery`. `tempo` dan `after_delivery` butuh `tempo_days`, dihitung sejak semua barang diterima (`due_date`)
- `paid` = boleh dikerjakan (`started_at`), sedangkan lunas = `paid_at` terisi. Tempo berjalan sesudah customer setuju; DP sesudah DP-nya cukup. DO boleh sebelum lunas hanya untuk `after_delivery`
- DP dan pelunasan belum menjadi penjualan. Saat lunas dibuat satu transaksi penuh di tanggal itu; yang lewat Midtrans tercatat sebagai transaksi `partial`, yang tidak tampil di Riwayat
- `after_delivery` memakai batas hutang customer, dikenali dari nomor WhatsApp-nya. DO ditahan selama customer itu punya tagihan lain yang lewat jatuh tempo
- Worker `payment-reminder` (mulai 09.00 WIB) mengirim invoice ke customer 3 hari sebelum jatuh tempo, di harinya, sehari sesudahnya, lalu tiap 7 hari. Berhenti selama ada bukti transfer yang belum dicek
- SO menjadi `sent` otomatis setelah semua barangnya ada di DO `received`. Satu SO boleh beberapa DO (kirim bertahap); `deliveries` ikut di detail dan daftar SO
- Yang diterima kurang (`deliveries[].items[].received_quantity`) kembali menjadi sisa kirim, dan return hanya sebanyak yang benar-benar diterima
- SO yang dibayar di Midtrans Sandbox (`is_test`) tidak memotong stok, tidak dihitung di `items[].outstanding`, dan ongkirnya tidak masuk Pengeluaran
- SO boleh dibuat walau stoknya belum ada. Stok (`items[].stock`) baru diperiksa dan dipotong saat DO terbit, juga untuk DO pengganti, dan kembali saat DO batal. `deliveries[].items[].stock_before` = stok sebelum dipotong, kosong untuk DO lama
- Stok tidak dikunci untuk SO lunas, jadi Kasir tetap boleh menjualnya. `items[].outstanding` = jumlah produk itu yang belum dikirim di semua SO lunas, dan `items[].in_production` = yang sedang diproduksi; stok kurang kalau `outstanding` melebihi `stock`
- `do_no` lewat naming-series (`DO/2026/N2TW/0000001`)
- Tidak ada endpoint untuk menandai lunas sendiri: hanya dari Midtrans, atau dari bukti transfer yang dikirim customer
- Pembayarannya disimpan di `transactions` dengan asal `SALES ORDER` dan `sales_order_id`. Pembayarannya tidak memotong stok, tidak ikut Order Customer, dan refund-nya membuat SO `cancelled`
- Invoice PDF dikirim otomatis saat SO diterima atau dibuat admin (dengan link bayar), saat bukti transfer ditolak, dan saat lunas. Hasilnya di `invoice_sent_at` dan `invoice_error`
- `bonus_share_ids` di `POST /` dan `/:id/confirm` memasukkan jatah customer ke SO baru: barangnya jadi baris Rp 0 (`is_bonus`), uangnya ke `discount_amount`. `total` yang dikirim form adalah sebelum potongan itu; `total` yang tersimpan sudah sesudahnya. `bonus_shares` (asal PO-nya) hanya untuk penjual, tidak pernah tampil ke customer
- DO pengganti dari return (`return_order_id`) ikut di `deliveries`, tetapi di luar hitungan sisa kirim dan status SO
- `so_no` digenerate lewat naming-series (`SO/2026/N2TW/0000001`). Nama, satuan, harga, dan lama pengerjaan produk disalin ke SO

### Delivery Order (DO & POD) — `/api/delivery-orders`

Daftar DO semua Sales Order. Butuh menu `Sales Order`, dan karyawan hanya melihat cabangnya. Membuat, menyelesaikan, dan membatalkan DO tetap lewat `/sales-orders/:id/deliveries`.

| Method | Endpoint | Auth | Keterangan |
|---|---|---|---|
| GET | `/` | Bearer | `status`: `running` (bawaan; `shipping` dan `checking`, yang paling lama di atas), `checking` (foto customer belum dicek), `received`, atau `cancelled`. `search` nomor DO, nomor SO, nama usaha, atau penerima; `company_id`; `page`, `limit`. Tiap baris membawa `sales_order` (nomor, pembeli, cabang, barang) |

### Hutang Piutang — `/api/debts`
Tagihan yang belum lunas. Butuh menu `Hutang Piutang`, dan karyawan hanya melihat cabangnya. Menagih, memberi waktu, dan menutup tagihan memakai endpoint `/sales-orders`; membayar supplier memakai `/purchase-orders`.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/receivables` | Bearer | Piutang: SO DP dan Tempo yang sudah berjalan. Balasannya `{ summary: { total, overdue }, rows, pagination }`; `rows[].days_past` positif = telat, kosong = barangnya belum diterima semua. `company_id`, `search` |
| GET | `/payables` | Bearer | Hutang: semua PO yang belum lunas dan tidak batal, bentuknya sama ditambah `debit_note` (`state` = `checking` atau `unanswered`, `count`, `amount`) kalau ada debit note yang masih bisa memotongnya |
| GET | `/payables/:id` | Bearer | Sebelum membayar: PO-nya (`order`), `deductions` (return dan debit note yang sudah memotong), dan `debit_notes` yang masih terbuka. Boleh dengan menu `Purchase Order` |
| GET | `/customers` | Bearer | Customer dengan batas hutang dan yang terpakai. `search` (nama atau nomor) |
| GET | `/customers/:phone` | Bearer | Satu customer: batas, terpakai, tagihannya, dan riwayatnya (`history`) |
| GET | `/customers/:phone/credit` | Bearer | Batas dan sisanya, untuk form Sales Order. Boleh dengan menu `Sales Order` |
| PUT | `/customers/:phone/credit` | Owner | Atur batas `{ customer_name, credit_limit, tempo_days }`. `credit_limit` 0 = tidak boleh berhutang |

### Return — `/api/return-orders`
Dua jenis (`kind`): `damaged` = barang rusak dari DO yang sudah diterima, `unfulfilled` = barang SO lunas yang tidak bisa dikirim. Butuh menu `Return`, dan karyawan hanya melihat return cabangnya. Tabelnya sama dengan return ke supplier, dibedakan oleh `type` (`sales`/`purchase`); endpoint ini hanya tipe `sales`.

Status: `proposed` (menunggu persetujuan customer) → `open` (resmi, terkunci) → `done`. Customer bisa minta diubah (`revising`), lalu penjual mengusulkan lagi. `cancelled` dari mana saja sebelum `done`.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar return, terbaru dulu. `status`, `company_id`, `search` (nomor return, DO, SO, atau nama customer) |
| GET | `/deliveries` | Bearer | DO yang masih bisa di-return, dengan sisa tiap barangnya (`items[].rest`). `company_id`, `search` |
| GET | `/orders` | Bearer | SO lunas yang barangnya belum semua dikirim (`items[].rest`). `company_id`, `search`, `order_id` |
| POST | `/` | Bearer | Buat usulan (multipart): `kind`, `items` (teks JSON `[{ item_id, quantity }]`), `reason`. `damaged`: `delivery_order_id`, foto di field `photo` (maks 10MB), `resolution` `replacement`/`refund`, dan `refund_amount` (kosong = seharga barangnya). `unfulfilled`: `sales_order_id`, selalu uang kembali seharga barangnya |
| GET | `/:id` | Bearer | Detail return, riwayat usulannya (`history`), dan DO penggantinya (`replacements`) |
| GET | `/:id/goods` | Bearer | Barang untuk form ubah jumlah selama belum resmi, dengan paling banyaknya (`rest`) |
| PUT | `/:id` | Bearer | Usulkan jumlah baru `{ items, refund_amount }` selama belum resmi; harus disetujui lagi |
| POST | `/:id/approval` | Bearer | Catat persetujuan customer di luar link (multipart): `name`, `account` (rekening, kalau uang kembali), dan buktinya di field `proof` (wajib) |
| POST | `/:id/send` | Bearer | Kirim ulang dokumen dan link-nya ke WhatsApp |
| GET | `/:id/pdf` | Bearer | Dokumennya sesuai status sekarang: usulan, resmi, atau batal |
| POST | `/:id/replacement` | Bearer | Buat DO barang pengganti. Isiannya seperti `POST /sales-orders/:id/deliveries` tanpa `items`: jumlahnya sebanyak yang belum diterima customer. Balasannya `{ delivery_id, return_order }` |
| POST | `/:id/refund` | Bearer | Simpan bukti transfer (multipart, field `proof`) sebesar uang yang disetujui. Return menjadi `done` |
| POST | `/:id/cancel` | Bearer | Batalkan `{ reason }` (wajib). 409 kalau DO penggantinya belum dibatalkan |

- SO yang belum lunas: uang return memotong sisa tagihannya dulu (`offset_amount`), dan hanya selebihnya yang ditransfer. Tanpa uang yang ditransfer, return langsung `done` saat resmi, dan rekening tidak diminta
- Jumlah di return `unfulfilled` langsung ditahan dari DO sejak diusulkan, dan dilepas kalau batal
- Uang `unfulfilled` selesai: kalau semua barang SO dikembalikan, SO dan transaksinya batal; kalau sisanya sudah diterima semua, SO selesai; selain itu sisanya tetap jalan
- `replacement`: DO penggantinya diurus lewat endpoint DO di `/sales-orders` (boleh dengan menu `Return`), dan return menjadi `done` saat DO itu `received`
- `refund`: uangnya ditransfer sendiri oleh usaha. Dashboard, total cabang, dan penjualan per produk berkurang di tanggal uangnya kembali (`counted_at`), atau di tanggal lunasnya kalau SO-nya belum lunas saat itu; jumlah terjual dan jumlah transaksi tidak berubah. SO yang dibayar lewat Midtrans Sandbox (`is_test`) tidak mengurangi laporan
- `return_no` lewat naming-series (`RT/2026/N2TW/0000001`)

### Persetujuan Return — `/api/return-documents`
Tanpa login, dibuka customer atau supplier dari link di WhatsApp (halaman `/persetujuan/:id`). `:id` = id return.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/:id` | - | Isi return dan nomor usulannya (`version`), tanpa nomor WhatsApp dan alamat |
| GET | `/:id/pdf` | - | Dokumennya |
| POST | `/:id/approve` | - | Setuju `{ name, account, version }`; `account` hanya kalau `needs_account`. 409 kalau usulannya sudah diganti |
| POST | `/:id/change-request` | - | Minta diubah `{ name, note, version }` |

### Produksi — `/api/productions`
Mengolah bahan Inventory menjadi stok produk. Butuh menu `Produksi`, dan karyawan hanya melihat produksi cabangnya.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar produksi, yang berjalan di atas. `status` = `running`, `done`, `cancelled`; `company_id`, `search` (nomor, produk, atau yang mengerjakan) |
| GET | `/materials?product_id=&quantity=` | Bearer | Hitungan bahan sebelum mulai: `max` (paling banyak yang bisa dibuat) dan `materials` (`needed`, `stock`, `short`) |
| POST | `/` | Bearer | Mulai `{ product_id, quantity, worker_name }`. Bahannya langsung terpotong; 409 kalau kurang |
| GET | `/:id` | Bearer | Detail beserta bahan yang dipakai dan `product_stock` |
| POST | `/:id/finish` | Bearer | Selesai `{ result_quantity, failure_note }`. Hanya hasil yang jadi yang masuk stok; `failure_note` wajib kalau kurang dari rencana |
| POST | `/:id/cancel` | Bearer | Batalkan yang masih `running` `{ reason }` (wajib). Bahannya kembali |

- Produk `made_to_order` tidak diproduksi: `stock`-nya di `/api/products` adalah jumlah yang bisa dibuat dari bahannya, dan `missing_materials` menyebut bahan yang habis
- `GET /api/products/:id/materials` (menu Produk): bahan untuk satu produk (`needed`, `stock`, `cost`), `max` (yang bisa dibuat sekarang), `material_cost`, `next_material_cost` (sesudah stok lama habis), `rising_materials` (bahan yang belanja terakhirnya lebih mahal), dan `is_produced`
- Produksi yang selesai membawa `material_cost`, `unit_cost` (modal per hasil yang jadi), serta `stock_before` dan `cost_before` (stok lama yang ikut dirata-rata). `null` kalau ada bahan tanpa harga
- Produk nonaktif tidak muncul di Kasir, menu QR, toko partai, dan Sales Order baru. SO yang sudah ada tetap bisa diproduksi dan dikirim
- Stok masuk yang dipakai produksi berjalan tidak bisa dihapus
- `production_no` lewat naming-series (`PRD/2026/N2TW/0000001`)

### Purchase Order — `/api/purchase-orders`
Pesanan bahan ke supplier. Butuh menu `Purchase Order`, dan karyawan hanya melihat PO cabangnya. Tidak terhubung dengan Sales Order; keduanya hanya bertemu lewat stok Inventory.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar PO. `stage` = `running` (barang belum lengkap, belum dibayar, atau uangnya masih dicek supplier) atau `history`; `status` = `ordered`, `partial`, `received`, `cancelled`; `company_id`, `search` (nomor PO, supplier, atau barang) |
| GET | `/materials?company_id=` | Bearer | Bahan yang pernah masuk Inventory atau pernah dipesan di cabang itu: nama, satuan, dan harga PO terakhir. `search`, maksimal 50 |
| POST | `/` | Bearer | Terbitkan PO `{ company_id, supplier_id, needed_date, note, items: [{ name, quantity, price, pack_unit, pack_size, unit_id, products }] }`, ditambah cara bayar seperti di Sales Order (tanpa `deposit_refundable`). Kalau `pack_unit` dan `pack_size` (karton isi 48) diisi, `quantity` dan `price` per satuan besar; yang tersimpan tetap per satuan stoknya. `unit_id` dan `products` (`[{ product_id, quantity, unit_id }]`, produk pemakainya) wajib untuk bahan baru dan diabaikan untuk yang sudah dikenal. PDF dan link persetujuannya langsung dikirim ke WhatsApp supplier |
| GET | `/:id` | Bearer | Detail: `items[].received`, `payable`, `receipts`, dan `expenses` (catatannya di Pengeluaran) |
| GET | `/:id/note` | Bearer | PO dalam PDF |
| POST | `/:id/note/send` | Bearer | Kirim ulang PDF ke WhatsApp supplier |
| POST | `/:id/receipts` | Bearer | Barang datang (multipart): `items` (teks JSON `[{ item_id, quantity, rejected, reject_reason, extra }]`), `received_by`, dan foto surat jalan supplier di field `photo` (maks 10MB). `quantity` = semua yang datang. Yang `rejected` butuh alasan dan foto `reject_photo`, tidak masuk stok, dan tetap ditunggu. Yang baik tetapi melebihi pesanan butuh `extra`: `bonus` (masuk stok, tidak ditagih) atau `return` |
| POST | `/:id/payment` | Bearer | Bayar sesuai jadwalnya: penuh, DP, atau sisanya (`due_now`) (multipart): `paid_date`, `amount` (yang tampil di form; 409 kalau tagihannya sudah berubah), dan bukti transfer di field `proof` (maks 5MB). Tercatat di Pengeluaran, dan bukti pembayarannya dikirim ke WhatsApp supplier untuk dicek |
| GET | `/:id/payments/:paymentId/document` | Bearer | Bukti pembayaran dalam PDF, berisi foto buktinya |
| POST | `/:id/payments/:paymentId/send` | Bearer | Kirim bukti lagi ke WhatsApp supplier (multipart), boleh dengan `proof` yang baru. Jawaban "belum diterima" dikosongkan supaya supplier mengecek ulang |
| POST | `/:id/payments/:paymentId/cancel` | Bearer | Transfer gagal atau salah rekening `{ reason }`, hanya sesudah supplier menjawab belum diterima, atau kalau konfirmasinya otomatis. PO kembali belum lunas dan Pengeluarannya dibalik |
| POST | `/:id/shares` | Bearer | Bagikan bonus dan potongan `{ items: [{ item_id, quantity }], amount }` ke satu SO (`sales_order_id`), atau simpan untuk SO customer berikutnya (`customer_name`, `customer_phone`). Butuh menu `Sales Order` juga |
| GET | `/:id/bonus-report` | Bearer | Laporan Bonus dalam PDF, sama dengan yang dilihat supplier |
| POST | `/:id/shares/:shareId/cancel` | Bearer | Tarik lagi, selama barangnya belum masuk surat jalan dan SO-nya belum lunas. Butuh menu `Sales Order` juga |
| POST | `/:id/close` | Bearer | Sisa barang tidak dikirim `{ reason }`, hanya untuk `partial`. PO yang sudah dibayar wajib menyertakan `proof` uang yang kembali |
| POST | `/:id/cancel` | Bearer | Batalkan `{ reason }` sebelum ada barang yang datang. `proof` seperti di `/close` |

- PO yang terbit tidak bisa diubah atau dihapus. Data supplier, alamat, nama barang, dan harganya disalin saat terbit
- PO resmi (`approved_at`) sesudah supplier menekan Saya Setuju di link-nya. Barang tetap bisa diterima dan dibayar tanpanya. `change_request` = yang supplier minta diubah; karena PO terkunci, batalkan lalu buat yang baru
- `remaining` = hutang yang tersisa sesudah pembayaran dan return (`credit_amount`), `paid_at` baru terisi saat lunas. Owner diingatkan lewat tombol lonceng dan WhatsApp 3 hari sebelum jatuh tempo dan di harinya
- Status barang dan pembayaran terpisah: boleh dibayar sebelum atau sesudah barang datang. Kalau sisanya ditutup sebelum dibayar, yang ditagih (`payable`) hanya barang yang datang
- `payments[].state`: `waiting` (supplier belum menjawab), `received`, `denied` (belum diterima, alasannya di `denied_note`), `cancelled`. Jawaban supplier tidak menahan penerimaan barang
- Supplier yang tidak menjawab 3 hari sejak bukti pertama kali terkirim (`auto_confirm_at`) dianggap sudah menerima (`is_auto_confirmed`), dan diingatkan sekali di hari ke-2. Kirim ulang tidak mengulang hitungannya, dan sesudah menjawab belum diterima tidak ada penutupan otomatis
- Tiap kedatangan menjadi stok masuk baru di Inventory. Jumlah maksimal 2 angka di belakang koma, dan subtotal dibulatkan ke rupiah
- Uang yang kembali dari supplier menjadi Pengeluaran bernilai negatif di tanggal diterimanya. Baris Pengeluaran dari PO (`purchase_order_id`) tidak bisa dihapus
- Bonus dari supplier = baris `items` dengan `is_bonus: true` tanpa harga; potongannya = `discount_amount` (rupiah), dan `total` sudah dikurangi itu. Modal bahannya dibagi rata dengan bonus senama yang datang bersamaan
- `bonus` di detail = yang datang, sudah dibagikan, dan sisanya. Barang bisa dibagikan sesudah datang, potongan sesudah ada barang yang datang, dan yang tidak dibagikan tetap milik sendiri. SO yang batal atau ditolak mengembalikan jatahnya
- Supplier melihat pembagiannya di link PO (`bonus_report`): nomor SO, nama customer, dan jumlahnya, tanpa harga jual, nomor WhatsApp, dan alamat. Yang belum masuk SO tidak dilaporkan. Setiap Senin 09.00 WIB PDF-nya dikirim ke supplier kalau ada pembagian baru
- Potongan hanya untuk SO yang belum lunas, lebih kecil dari sisa tagihannya, dan tanpa bukti transfer yang menunggu dicek. Barang bonus boleh menyusul selama SO belum selesai dikirim
- `po_no` lewat naming-series (`PO/2026/N2TW/0000001`). Supplier nonaktif tidak bisa dipesan, dan supplier yang sudah punya PO tidak bisa dihapus

### PO untuk Supplier — `/api/supplier-orders`
Tanpa login, dibuka dari link di WhatsApp (`/pesanan-supplier/:id` di frontend).

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Isi PO dan jawabannya. Tanpa catatan pembayaran |
| GET | `/:id/pdf` | PDF yang sama dengan yang dikirim ke WhatsApp |
| GET | `/:id/bonus-report` | Laporan Bonus dalam PDF |
| POST | `/:id/approve` | Setuju `{ name }`. PO menjadi resmi, PDF resminya dikirim ke supplier, dan pembeli mendapat notifikasi |
| POST | `/:id/change-request` | Minta diubah `{ name, change }`. Pembeli mendapat notifikasi; supplier masih bisa setuju sesudahnya |

### Bukti Bayar untuk Supplier — `/api/supplier-payments`
Tanpa login, dibuka dari link di WhatsApp (`/bukti-bayar/:id` di frontend). `:id` = id pembayaran.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Jumlah, rekening tujuan, tanggal transfer, sisa tagihan, return dan debit note yang memotongnya (`deductions`), dan foto buktinya |
| GET | `/:id/pdf` | PDF yang sama dengan yang dikirim ke WhatsApp |
| POST | `/:id/received` | Uang sudah diterima `{ name }`. Dokumennya menjadi resmi dan dikirim ke supplier, dan pembeli mendapat notifikasi |
| POST | `/:id/not-received` | Uang belum diterima `{ name, note }`. Pembeli mendapat notifikasi; supplier masih bisa menekan sudah diterima sesudahnya |

### Promo & Bonus partai — `/api/trade-promos`
Promo untuk Sales Order, terpisah dari Event & Promo yang untuk eceran. Butuh menu `Debit & Credit Note`, dan karyawan hanya melihat promo cabangnya. Yang baru hanya bisa dibuat di cabang Supply Chain atau Keduanya (409 di cabang Layanan & Penjualan); yang sudah ada tetap bisa dibaca dan diselesaikan.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar promo. `stage` = `running`, `waiting`, `history`; `company_id`, `search` (nomor, nama, atau supplier) |
| POST | `/` | Bearer | Terbitkan `{ company_id, name, funded_by, supplier_id, form, value, product_ids, min_quantity, buy_quantity, free_quantity, free_product_id, free_goods, budget, starts_on, ends_on, claim_until, customers, as_draft }`. `funded_by` = `supplier` atau `self`; `form` = `percent`, `amount` (rupiah per satuan), atau `goods` (setiap beli `buy_quantity` gratis `free_quantity`, `value` = pengganti uang per barang gratis). `budget` dalam rupiah, atau jumlah barang untuk `goods`; kosong = tanpa batas |
| GET | `/materials` | Bearer | Bahan di Inventory cabang `company_id` untuk dijadikan barang gratis, `search`: `[{ name, unit, stock }]` |
| GET | `/:id` | Bearer | Detail beserta `usages`, SO yang memakainya. `usages[].claim.state` = `ready`, `claimed`, `undelivered`, `returning`, `empty`, `cancelled` |
| PUT | `/:id` | Bearer | Ubah, hanya sebelum resmi. Supplier menyetujui lagi |
| GET | `/:id/letter`, `/:id/report` | Bearer | Surat Promo dan laporan pemakaian dalam PDF |
| POST | `/:id/send` | Bearer | Kirim ulang Surat Promo ke WhatsApp supplier |
| POST | `/:id/allow` | Bearer | Owner mengizinkan promo `self` buatan karyawan |
| POST | `/:id/stop` | Bearer | Hentikan yang resmi, atau batalkan yang belum `{ reason }` |

- `funded_by: supplier` baru bisa dipakai (`active`) sesudah supplier setuju lewat link-nya. `self` langsung aktif kalau Owner yang membuat
- Barang gratis yang bukan produk memakai `free_goods`, bukan `free_product_id`: `{ source: material, name }` dari Inventory (stoknya terpotong saat DO terbit dan bertambah saat supplier mengganti barang), atau `{ source: other, name, unit }` yang stoknya tidak dicatat. Baris SO-nya `product_id` kosong
- `POST /api/sales-orders/promos` `{ company_id, customer_phone, items }` membalas promo yang cocok dengan isi form, potongannya, dan sisa limitnya. `POST /api/sales-orders` menerima `trade_promo_id`, dan `over_limit: self` (hanya Owner) kalau selisih di atas limit ditanggung sendiri
- Satu SO satu promo. `price` di SO sudah sesudah potongan dan `normal_price` sebelumnya; barang gratis menjadi baris sendiri (`is_bonus`) seharga 0. Limit terpakai saat SO terbit dan kembali kalau SO batal. SO dari toko online belum bisa memakai promo

### Promo untuk Supplier — `/api/supplier-promos`
Tanpa login, dibuka dari link di WhatsApp (`/promo-supplier/:id` di frontend). Harga jual, nomor WhatsApp, dan alamat customer tidak pernah ikut.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Isi promo dan pemakaiannya |
| GET | `/:id/letter`, `/:id/report` | PDF yang sama dengan yang dikirim ke WhatsApp |
| POST | `/:id/approve` | Setuju `{ name, version }`. 409 kalau isinya sudah diubah sejak dibuka |
| POST | `/:id/change-request` | Minta diubah `{ name, note, version }` |
| POST | `/:id/stop` | Hentikan `{ name, note }`. Pesanan yang sudah memakainya tetap bisa diklaim |

### Kesepakatan Supplier — `/api/agreements` dan `/api/supplier-agreements`
Harga (`price`) dan biaya (`cost`) yang disepakati dengan supplier. Butuh menu `Debit & Credit Note`, dan karyawan hanya melihat cabangnya. Yang baru hanya bisa dibuat di cabang Supply Chain atau Keduanya (409 di cabang Layanan & Penjualan); yang sudah ada tetap bisa dibaca dan diselesaikan.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/api/agreements` | Bearer | Daftar gabungan promo, bonus, harga, dan biaya. `type`, `stage` (`waiting`, `running`, `history`), `company_id`, `search`. `claimable` = yang sudah bisa ditagih |
| POST | `/api/supplier-agreements` | Bearer | Buat (multipart kalau ada bukti di field `proof`, maks 5MB) `{ company_id, supplier_id, kind, starts_on, ends_on, as_draft }`, dengan `prices` `[{ name, price, unit_id, pack_unit, pack_size }]` untuk `price`, atau `name` dan `max_amount` (per PO, kosong = semua) untuk `cost` |
| GET | `/api/supplier-agreements/materials` | Bearer | Nama barang yang pernah dibeli atau ada di stok |
| GET, PUT | `/api/supplier-agreements/:id` | Bearer | Detail, dan ubah sebelum disetujui |
| GET | `/api/supplier-agreements/:id/pdf` | Bearer | Suratnya dalam PDF |
| POST | `/api/supplier-agreements/:id/send`, `/:id/stop` | Bearer | Kirim ulang ke WhatsApp supplier, atau hentikan `{ reason }` |
| GET | `/api/purchase-orders/agreed-prices` | Bearer | Harga sepakat yang berlaku hari ini untuk satu supplier, `company_id`, `supplier_id`. `price` per satuan terkecil |

Supplier membukanya tanpa login di `/api/public-supplier-agreements/:id` (`/kesepakatan-supplier/:id` di frontend): `GET`, `GET /pdf`, `POST /approve` `{ name, version }`, `POST /change-request` `{ name, note, version }`.

### Debit Note — `/api/debit-notes`
Tagihan ke supplier dengan `type` `promo`, `bonus`, `price` (harga di PO lebih mahal dari yang benar), atau `cost` (biaya yang ditanggung supplier). Butuh menu `Debit & Credit Note`, dan karyawan hanya melihat klaim cabangnya. Yang baru hanya bisa dibuat di cabang Supply Chain atau Keduanya (409 di cabang Layanan & Penjualan); yang sudah ada tetap bisa dibaca dan diselesaikan.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar. `stage` = `waiting`, `checking` (penggantiannya menunggu dicek), `open`, `paid`, `cancelled`; `type`, `company_id`, `search` |
| POST | `/` | Bearer | Buat (multipart kalau ada bukti di field `proof`). Promo dan bonus: `{ trade_promo_id, usage_ids }`. Harga: `{ type: price, purchase_order_id, items: [{ item_id, price }], description }`. Biaya: `{ type: cost, purchase_order_id, expense_id, supplier_agreement_id, description }`. Jumlahnya dihitung server |
| GET | `/price-choices` | Bearer | PO yang harganya lebih mahal dari kesepakatan, atau yang cocok dengan `search` / `order_id` |
| GET | `/cost-choices` | Bearer | PO dan Pengeluaran yang bisa ditagih, `company_id`, `supplier_agreement_id` |
| GET | `/:id` | Bearer | Detail beserta `usages`, `payments`, `remaining`, dan `returned_orders` (SO yang di-return sesudah diklaim) |
| PUT | `/:id` | Bearer | Ganti isinya sebelum disetujui; yang dikeluarkan bisa ditagih lagi |
| GET | `/:id/pdf` | Bearer | Debit note dalam PDF |
| GET | `/:id/proofs/:usageId` | Bearer | Bukti satu SO untuk supplier, tanpa harga jual |
| POST | `/:id/send` | Bearer | Kirim ulang ke WhatsApp supplier |
| POST | `/:id/cancel` | Bearer | Batalkan `{ reason }` sebelum disetujui |
| POST | `/:id/payments/:paymentId/accept` | Bearer | Setujui penggantian (multipart): `amount` untuk transfer, `quantity` dan foto `photo` (maks 10MB) untuk barang |
| POST | `/:id/payments/:paymentId/reject` | Bearer | Tidak sesuai `{ reason }`; supplier dikabari untuk mengirim lagi |

- `proposed` → `open` (supplier setuju, belum lunas) → `paid`. Lunas tidak pernah terjadi sendiri: hutang, Pengeluaran, dan stok baru berubah saat penggantiannya disetujui
- Transfer menjadi Pengeluaran bernilai negatif (`debit_note_id`), potong tagihan mengurangi hutang satu PO, dan barang menambah stok. Yang diterima boleh sebagian; sisanya diganti lagi dengan cara apa pun
- Harga: yang dihitung hanya barang diterima, dikurangi return uang kembali dan yang sudah ditagih. Harga di luar kesepakatan wajib berbukti dan berpenjelasan. Saat lunas, harga beli stoknya dibetulkan; penjualan yang sudah tercatat tidak berubah
- Biaya: satu Pengeluaran hanya untuk satu debit note, dan batas di kesepakatan dihitung per PO. Harga dan biaya tidak bisa diganti barang
- Barang pengganti untuk produk `made_to_order` masuk ke bahannya, dan hanya bisa kalau bahannya satu macam
- Worker `trade-promo` (mulai 09.00 WIB) mengingatkan batas klaim (14, 7, 1 hari), klaim yang belum diganti dan yang belum dicek, dan mengirim laporan pemakaian ke supplier tiap Senin

### Debit Note untuk Supplier — `/api/supplier-debit-notes`
Tanpa login, dibuka dari link di WhatsApp (`/klaim-supplier/:id` di frontend).

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Klaim, bukti pemakaian, dan `options` (rekening, PO yang bisa dipotong, boleh ganti barang atau tidak) selama menunggu penggantian |
| GET | `/:id/pdf`, `/:id/proofs/:usageId` | Debit note dan bukti tiap SO dalam PDF |
| POST | `/:id/approve` | Setuju `{ name, version }`. Penggantiannya ditunggu 14 hari (`pay_by`) |
| POST | `/:id/change-request` | Minta diubah `{ name, note, version }` |
| POST | `/:id/payments` | Kirim penggantian (multipart): `name`, `method` (`transfer`, `offset`, `goods`), `sent_on`, `amount` atau `quantity` (kosong = seluruh sisanya), `purchase_order_id` untuk `offset`, dan bukti di field `proof` (maks 5MB, boleh kosong untuk `goods`). Hanya PO yang barangnya sudah selesai diterima yang bisa dipotong |

### Credit Note — `/api/credit-notes`
Potongan untuk customer yang invoice-nya sudah disetujui, dengan `type` `price` (harga di invoice kemahalan), `discount` (potongan menyusul), atau `cost` (biaya yang ditalangi customer). Hanya uang: stok tidak berubah. Butuh menu `Debit & Credit Note`; karyawan hanya melihat cabangnya, dan credit note buatannya menunggu izin Owner (`review`) sebelum terkirim. Yang baru hanya bisa dibuat di cabang Supply Chain atau Keduanya (409 di cabang Layanan & Penjualan); yang sudah ada tetap bisa dibaca dan diselesaikan.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar. `stage` = `waiting` (menunggu Owner atau customer), `balance`, `transfer`, `done`, `cancelled`; `type`, `company_id`, `search` |
| POST | `/` | Bearer | Buat. Harga: `{ type: price, sales_order_id, items: [{ item_id, price }], description }`, price = harga benar per satuan di SO. Lainnya: `{ type, sales_order_id, amount, description }`. `excess_use` (`balance` atau `transfer`) wajib kalau potongannya lebih besar dari sisa tagihan |
| GET | `/order-choices` | Bearer | SO yang bisa diberi credit note: sudah disetujui customer (Lunas, atau DP/Tempo yang syaratnya disetujui), tidak batal, beserta `remaining` dan `room` (nilai SO dikurangi credit note lain) |
| GET | `/balances` | Bearer | Saldo customer `company_id` dan `customer_phone`, untuk Buat SO dan Terima Pesanan (menu `Sales Order` cukup) |
| GET | `/:id` | Bearer | Detail beserta `uses` (SO yang memakai saldonya) dan `rest_balance` |
| PUT | `/:id` | Bearer | Ganti isinya sebelum disetujui customer |
| POST | `/:id/allow` | Owner | Izinkan credit note buatan karyawan, lalu terkirim ke customer |
| POST | `/:id/transfer` | Bearer | Bukti transfer ke rekening yang diisi customer (multipart `proof`, maks 5MB); Luma tidak mengirim uang |
| GET | `/:id/pdf` | Bearer | Credit note dalam PDF |
| POST | `/:id/send` | Bearer | Kirim ulang ke WhatsApp customer |
| POST | `/:id/cancel` | Bearer | Batalkan `{ reason }` sebelum disetujui customer |

- `review` → `proposed` → (`revising`) → disetujui: bagian yang muat memotong sisa tagihan SO (`sales_orders.credit_amount`, sama dengan return), lalu sisanya `balance` (saldo) atau `transfer` → `done`. Jumlah semua credit note satu SO tidak boleh melebihi nilai SO-nya
- Saldo berlaku di cabang yang menerbitkannya, dikenali dari nomor WhatsApp. `credit_note_ids` di `POST /sales-orders` dan `POST /sales-orders/:id/confirm` memotongnya sesudah promo dan potongan dari PO (`balance_amount`). Saldo yang menutup semuanya membuat SO langsung lunas Rp 0; SO yang batal mengembalikan saldonya
- `sales_orders.note_amount` membuat uang return memakai harga sesudah dipotong, jadi tidak kembali dua kali. Laporan penjualan berkurang sebesar bagian yang memotong tagihan atau ditransfer; bagian saldo baru mengurangi penjualan saat dipakai
- `GET /api/supplier-agreements/price-overlap?company_id&supplier_id&names=a,b`: barang yang sudah punya harga sepakat dengan supplier itu, untuk peringatan saat membuat promo atau klaim

### Credit Note untuk Customer — `/api/customer-credit-notes`
Tanpa login, dibuka dari link di WhatsApp (`/credit-note/:id` di frontend). Yang masih menunggu izin Owner tidak bisa dibuka.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Rincian, tagihan sebelum dan sesudah dipotong (`bill`), dan `needs_account` kalau ada uang yang ditransfer |
| GET | `/:id/pdf` | Credit note dalam PDF |
| POST | `/:id/approve` | Setuju `{ name, version, account }`; `account` wajib kalau `needs_account` |
| POST | `/:id/change-request` | Minta diubah `{ name, note, version }` |

### Return ke Supplier — `/api/purchase-returns`
Barang rusak dari PO yang sudah datang. Butuh menu `Return`, dan karyawan hanya melihat return cabangnya. Status, persetujuan (oleh supplier), `PUT /:id`, `/:id/approval`, `/:id/send`, dan `/:id/pdf` sama dengan return penjualan.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | Daftar return, terbaru dulu. `status`, `company_id`, `search` (nomor return, PO, atau supplier) |
| GET | `/orders` | Bearer | PO yang barangnya masih bisa dikembalikan (`items[].rest`). `company_id`, `search` |
| POST | `/` | Bearer | Buat usulan (multipart, foto barang rusak di field `photo`, maks 10MB): `purchase_order_id`, `items`, `reason`, `resolution` `replacement`/`refund`, `refund_amount` (kosong = seharga barangnya) |
| GET | `/:id` | Bearer | Detail return beserta barang pengganti yang sudah datang (`receipts`) |
| POST | `/:id/replacement` | Bearer | Barang pengganti datang, isiannya seperti `/purchase-orders/:id/receipts`. Boleh bertahap; return `done` saat semuanya datang |
| POST | `/:id/refund` | Bearer | Uang dari supplier sebesar yang disetujui, dengan bukti transfer (`proof`). Mengurangi Pengeluaran |
| POST | `/:id/cancel` | Bearer | Batalkan `{ reason }` sebelum penggantinya datang |

- Stok berkurang saat supplier menyetujui, bukan saat usulan dibuat; kalau return resmi dibatalkan, stoknya kembali
- `refund` hanya untuk PO yang sudah dibayar. Return ke supplier tidak mengubah laporan penjualan

### Surat Jalan untuk Customer — `/api/delivery-notes`

Tanpa login, dibuka dari link di WhatsApp. Tidak memuat alamat, ongkir, atau foto.

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:id` | Isi surat jalan, driver, dan status DO |
| GET | `/:id/pdf` | PDF yang sama dengan yang dikirim ke WhatsApp |
| POST | `/:id/receipt` | Customer mengunggah foto surat jalan bertanda tangan (multipart, field `photo`, maks 10MB). Hanya DO jasa angkut yang `shipping`; DO menjadi `checking` |

Ongkir yang ditanggung penjual (`shipping_paid_by` = `company`) dicatat ke Pengeluaran satu kali, saat DO menjadi `received`.

### Cek Keaslian Dokumen — `/api/document-checks`

Tanpa login, dibuka dari QR di invoice, surat jalan, PO, bukti bayar PO, dan return (`/cek/:kind/:code` di frontend).

| Method | Path | Keterangan |
|---|---|---|
| GET | `/:kind/:code` | Isi dokumen yang tersimpan. `kind` = `so`, `do`, `po`, `rt`, `bb` (bukti bayar PO), `pr` (Surat Promo), `dn` (debit note), `ks` (kesepakatan harga atau biaya); `code` = `check_code`, bukan id. Tanpa id, nomor HP, alamat; nomor rekening disamarkan; surat jalan tanpa harga. Dokumen batal tetap terbuka dengan `state` = `cancelled` |

Semua dokumen dua pihak memakai `utils/official-document.ts`. Dokumen baru: kolom `check_code`, fungsi `check...` di modulnya, lalu satu baris di `document-checks/service.ts`.

### Tagihan Sales Order — `/api/sales-invoices`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/:id` | Tanpa login | Isi tagihan, statusnya, pengirimannya (nomor DO dan jumlah), cara bayar yang bisa dipilih (`options`), dan pembayaran yang sedang berjalan. `id` = id SO |
| GET | `/:id/pdf` | Tanpa login | Invoice PDF yang sama dengan yang dikirim ke WhatsApp |
| POST | `/:id/approve` | Tanpa login | Menyetujui syarat DP atau Tempo `{ name, terms_key }`. `terms_key` = `terms.key` yang tampil; 409 kalau syaratnya baru diganti |
| POST | `/:id/change-request` | Tanpa login | Minta syarat diubah `{ change }`; penjual mendapat notifikasi |
| POST | `/:id/pay` | Tanpa login | Bayar yang sedang ditagih (`due_now`) `{ payment_method: "QRIS" \| "VA" \| "E-WALLET", bank, ewallet, phone }`. Pembayaran sebelumnya yang masih terbuka ditutup |
| POST | `/:id/transfer-proof` | Tanpa login | Bukti transfer ke rekening cabang (multipart, field `proof`; JPG/PNG/WEBP/PDF, maks 5MB) |

- Id-nya acak dan menjadi link di invoice. Alamat, catatan, file bukti, dan nomor HP utuh tidak dikirim
- `options` hanya berisi yang bisa menerima jumlah itu (mis. QRIS maksimal Rp10 juta), dan `transfer` hanya ada kalau rekening cabangnya diisi (`bank_name`, `bank_account_no`, `bank_account_name` di `/cabangs`)
- Nomor VA berlaku 24 jam. Maksimal 5 percobaan per menit per tagihan (429)

### WhatsApp usaha — `/api/whatsapp`
Nomor pengirim invoice, yaitu nomor HP Owner di Profil. **Hanya role `Owner`**.

| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Owner | `{ is_linked, is_online, sender, phone }`. `sender` = nomor yang tertaut, `phone` = nomor di Profil |
| POST | `/link` | Owner | Kode 8 huruf untuk **Perangkat Tertaut** di WhatsApp Owner `{ phone, code }`. 409 kalau sudah terhubung, 429 kalau lebih dari 3 kali per menit |
| DELETE | `/` | Owner | Putuskan dan hapus data sambungannya |

- Pengirimnya container `whatsapp` ([GOWA](https://github.com/aldinokemal/go-whatsapp-web-multidevice)), satu perangkat per Owner dengan id Owner. Ini klien tidak resmi: WhatsApp bisa memblokir nomornya, jadi pakai hanya untuk pesan yang ditunggu penerimanya
- Container itu ikut menyimpan chat nomor yang tertaut di volume `whatsapp`; Luma tidak pernah membacanya
- Satu pesanan hanya dikirim sekali, dan pesanan tetap lunas walaupun invoice-nya gagal terkirim

### Bantuan & Masukan — `/api/feedbacks`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| POST | `/` | Bearer | Kirim laporan (multipart, field lampiran: `attachment`) |
| GET | `/` | Bearer | List + pagination/filter/sort/search + ringkasan per status |
| GET | `/:id` | Bearer | Detail beserta `histories` (riwayat status) & `responses` (tanggapan) |

Body POST: `type`, `title` (maks 150), `module` (maks 100), `details` (maks 2000), `attachment` (wajib; JPG/PNG/WEBP/PDF, maks 5MB).

Tipe (`type`): `bug`, `technical`, `feature`, `other`.
Status (`status`): `submitted` → `reviewing` → `in_progress` → `resolved` / `rejected`.

- `feedback_number` digenerate otomatis lewat naming-series (`FB/2026/N2TW/0000001`)
- Status awal selalu `submitted` dan langsung tercatat sebagai baris pertama `histories`
- `reporter_name` & data lampiran (`attachment_*`) diisi server, bukan dari body
- `?search=` mencari di `feedback_number`, `title`, dan `module`
- `?start_date=&end_date=` (YYYY-MM-DD, maks 90 hari) membatasi tanggal laporan dibuat
- Response list membawa `count_submitted`, `count_reviewing`, `count_in_progress`, `count_resolved`, `count_rejected` — dihitung dengan search & periode yang sama, tetapi **tanpa** filter `status`
- Belum ada endpoint ubah status / balas tanggapan: dilakukan tim Luma langsung, karena belum ada role admin platform

### Salinan — `/api/copy-jobs`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/running` | Bearer, menu Produk atau Kategori | Salinan yang sedang berjalan: `[{ id, kind, source_name, progress }]` |
| GET | `/:id` | Bearer, menu Produk atau Kategori | Satu salinan milik peminta: `status` (`running`, `done`, `skipped`, `failed`), `message`, dan `progress` atau `results`. Untuk aplikasi luar, karena notifikasi tidak terbuka lewat `x-api-key` |

Dipakai `POST /products/copy` (`kind` `PRODUCT`) dan `POST /flex-params/categories/copy` (`CATEGORY`):

- Isian yang salah langsung ditolak. Selebihnya balasannya `202` dengan `id` notifikasinya, tanpa menunggu salinannya
- `progress` adalah persen produk (atau kategori) dan foto yang sudah diproses, 0 sampai 99; setelah tersimpan semua, salinannya tidak lagi berjalan
- Notifikasinya berganti dari `*_COPY_RUNNING` ke hasilnya, dengan `details.results` per cabang: `copied`, `updated`, dan `skipped`. Salin produk menambahkan `without_category` (berapa yang dilewati karena kategorinya belum ada) dan `missing_categories` (`[{ name, products }]`)
- Satu usaha menjalankan satu salinan per jenis; yang berikutnya ditolak `409` sampai selesai. Produk dan kategori boleh berjalan bersamaan
- Worker `copy-jobs` menandai gagal salinan yang terputus karena server dimulai ulang

### Notifikasi — `/api/notifications`
| Method | URL | Auth | Keterangan |
|--------|-----|------|-----------|
| GET | `/` | Bearer | List terbaru + pagination, `is_read` per notifikasi, dan `count_unread` |
| POST | `/read` | Bearer | Tandai dibaca `{ "ids": [...] }`. Tanpa `ids` berarti semuanya |

Semua jenis ada di satu tabel `notifications` dan dibedakan lewat `type`:

| `type` | Kapan | `menu` | `reference_id` |
|---|---|---|---|
| `PAYMENT_SUCCESS` | Pembayaran lewat Midtrans lunas (Tunai tidak) | Riwayat Transaksi | transaksi |
| `PAYMENT_STOCK_SHORT` | Pembayaran lunas tetapi stoknya kurang | Riwayat Transaksi | transaksi |
| `TRANSACTION_REFUNDED` | Transaksi lunas dibatalkan | Riwayat Transaksi | transaksi |
| `SHIFT_DIFFERENCE` | Uang di laci tidak cocok saat kasir ditutup | Riwayat Transaksi | shift kasir |
| `STOCK_LOW`, `STOCK_EMPTY` | Penjualan membuat stok menjadi 10 atau kurang, atau habis | Produk | produk |
| `PRODUCT_COPY_RUNNING`, `CATEGORY_COPY_RUNNING` | Salin ke cabang lain sedang berjalan. Barisnya lalu berganti ke hasilnya; semuanya hanya untuk yang menyalin | Produk atau Kategori | cabang asal |
| `PRODUCT_COPY_DONE`, `CATEGORY_COPY_DONE` | Salinannya selesai, `details` berisi hasil per cabang | Produk atau Kategori | cabang asal |
| `PRODUCT_COPY_SKIPPED` | Selesai, tetapi ada produk yang dilewati karena kategorinya belum ada di cabang tujuan | Produk | cabang asal |
| `PRODUCT_COPY_FAILED`, `CATEGORY_COPY_FAILED` | Salinannya dibatalkan seluruhnya, alasannya di `message` | Produk atau Kategori | cabang asal |
| `PROMO_ENDING` | Promo berakhir besok | Event Promo | promo |
| `CONTENT_PUBLISHED`, `CONTENT_FAILED` | Tayang otomatis berhasil, atau gagal dan dilewati | Jadwal Tayang | tayang |
| `FEEDBACK_STATUS` | Status laporan diubah tim Luma, hanya untuk pelapornya | Bantuan & Feedback | riwayat status; laporannya di `details.feedback_id` |

- Owner melihat semuanya; karyawan hanya dari menu dan cabang yang boleh dibukanya
- Jenis baru: tambah `type` di `model.ts` dan fungsi pengirimnya di `events.ts`, tanpa tabel baru
- Worker `notifications` (tiap 5 menit) mengirim kabar promo dan status laporan, dan menghapus yang lebih dari 90 hari

## Naming Series

Generator nomor dokumen/SKU dengan format:

```
PREFIX/YEAR/COMPANY_CODE/0000001
```

Contoh: `PROD/2026/N2TW/0000001`

```ts
import { generateSerialNumber } from '../naming-series/service';

const sku = await generateSerialNumber('PRODUCT', owner_id, 'PROD', 2026, company_code, t);
// → PROD/2026/N2TW/0000001
```

- Counter terpisah per kombinasi `type_naming_series + owner_id + prefix + year + company_code`
- Tiap modul (`PRODUCT`, `INVOICE`) dan tiap owner punya urutan sendiri
- Ganti tahun → counter mulai dari `0000001` lagi
- Aman untuk request bersamaan (row-level lock)

## AI Connect (`/api/ai-connector`)

Akun AI (mis. Google Gemini untuk teks, gambar, dan video, ChatGPT untuk teks dan gambar, atau Claude untuk teks) **disimpan di Middleware AI, bukan di database Luma**, dan **setiap bisnis punya akun middleware sendiri**, dipakai lewat secret key (`msk_...`) yang disimpan terenkripsi per bisnis di `ai_connector_credentials`. Tidak ada key middleware di `.env`; yang umum untuk semua bisnis hanya `MIDDLEWARE_BASE_URL` dan 9Router (`NINEROUTER_*`). Semua endpoint hanya untuk role **Owner**.

- **Akun otomatis (bawaan):** saat Owner pertama kali membuka AI Connect, Luma mendaftarkan akun middleware untuk bisnis itu dengan **email asli Owner** (password acak, terenkripsi), membuat secret key-nya, dan menyimpannya. Owner langsung bisa login Gemini tanpa mendaftar di web middleware; bila ingin membuka web middleware, dia memakai "lupa password" di sana. Bila key-nya suatu saat ditolak, Luma login ulang & membuat key baru sendiri.
- **Email Owner sudah punya akun middleware:** akun otomatis tidak bisa dibuat (`existing_account_email` di status), jadi AI Connect meminta secret key dari akun itu.
- **Akun milik Owner (opsional):** Owner menempel secret key dari halaman Profil web middleware ("Pakai Secret Key"). Key dites dulu (ditolak = rollback). Login Gemini di web middleware & di Luma lalu saling berlaku. "Kembali ke Akun Luma" memakai lagi akun otomatisnya, beserta akun AI yang dulu dihubungkan lewat Luma.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/ai-connector` | Status: `configured`, `middleware` (`source` own/automatic, awal key, masih diterima atau tidak), `login_available`, dan `connections` (provider + akunnya). Akun otomatis dibuat di sini bila bisnis belum punya |
| PUT | `/api/ai-connector/middleware-key` | Pakai akun web middleware milik Owner `{ "api_key": "msk_..." }`, dites dulu ke middleware |
| DELETE | `/api/ai-connector/middleware-key` | Berhenti memakai akun milik Owner, kembali ke akun otomatis bisnis (akun web middleware tidak dihapus) |
| POST | `/api/ai-connector/login` | Mulai login lewat browser di server middleware. Body `{ "provider_id" }` (akun baru) atau `{ "account_id" }` (login ulang). Respons berisi `vnc_path` |
| GET | `/api/ai-connector/login/:id` | Pantau login sampai `state` = `saved` (akun tersimpan otomatis) atau `failed` |
| DELETE | `/api/ai-connector/login/:id` | Batalkan login |
| PUT | `/api/ai-connector/api-key` | Hubungkan layanan yang memakai API key (ChatGPT, Claude) `{ "provider_id", "api_key" }`, atau ganti key-nya. Key dites dulu, disimpan terenkripsi di middleware, dan tidak pernah dikirim balik |
| POST | `/api/ai-connector/accounts/:id/check` | Cek ulang sesi akun |
| PATCH | `/api/ai-connector/accounts/:id` | `{ "enabled": true/false }` |
| DELETE | `/api/ai-connector/accounts/:id` | Putuskan akun (ikut terhapus di middleware) |
| WebSocket | `/api/ai-connector/login/vnc?ticket=...` | Layar login (noVNC), diteruskan ke middleware. Akses lewat tiket dari `POST /login`, tanpa header Authorization |

Error 401 dari middleware (key salah) dikembalikan sebagai **502**, supaya FE tidak mengira sesi login Luma habis.

## Chat AI (`/api/ai-analyst`)

Khusus Owner. AI bisa butuh beberapa menit, lebih lama dari batas proxy untuk satu request (sekitar 90 detik), jadi pertanyaan dijawab di latar belakang (`ai-analyst/answers.ts`).

| Method | Endpoint | Fungsi |
|---|---|---|
| POST | `/api/ai-analyst/chat` | Kirim pertanyaan (JSON, atau form-data dengan `files`) → **202** `{ "answer_id" }` |
| GET | `/api/ai-analyst/answers/:id` | `status: "processing"`, atau `"done"` dengan `chat_id` dan `message`. Tanyakan berkala; bila gagal, error AI keluar di sini. Tersedia 10 menit, hanya untuk yang bertanya |
| GET / DELETE | `/api/ai-analyst/chats`, `/chats/:id` | Riwayat obrolan |
| POST | `/api/ai-analyst/files` | File yang ditulis AI menjadi PDF, Word, Excel, CSV, atau MD |

Bila AI-nya yang bermasalah, error membawa `code` supaya layar bisa menjelaskannya (`clients/ai-error.ts`): `ai_limit` (429, batas pemakaian habis), `ai_timeout` (503, terlalu lama), `ai_unavailable` (503, gangguan; bukan 502/504 karena isinya diganti Cloudflare), `ai_trial_used` (402, jatah coba habis dan belum ada akun AI sendiri). Pesan asli penyedia AI hanya masuk log.

**Siapa yang menjawab** (`ai-connector/trial.ts`, berlaku untuk Chat AI dan insight Dashboard): akun AI milik usaha di AI Connect dipakai lebih dulu dan tidak dihitung. 9Router bawaan Luma dipakai bersama semua usaha, jadi hanya jatah coba: 20 jawaban Chat AI dan 20 insight per usaha (`trial_chats` dan `trial_insights` di `ai_connector_credentials`, hanya naik bila 9Router yang menjawab). Setelah habis, hanya akun AI milik usaha yang menjawab. Pilihannya dikirim ke middleware lewat header `X-AI-Source`.

## Luma MCP (`/mcp` dan `/api/mcp-connections`)

Owner menyambungkan AI miliknya sendiri (Claude, ChatGPT, dll) ke data usahanya. AI itu **selalu lewat backend ini**: backend mengenali Owner dari key atau login, lalu meneruskan pesannya ke luma-mcp dengan `LUMA_MCP_API_KEY` dan `X-Luma-Context` yang ditandatangani per permintaan. Key ke luma-mcp tidak pernah keluar dari backend.

Semua sambungan ada di satu tabel, `mcp_connections` (dipakai bersama API integrasi), dan rahasianya hanya disimpan sebagai hash. Dua cara masuk:

- **Login Luma (`login`)** untuk Claude dan ChatGPT: OAuth dengan PKCE dan pendaftaran otomatis (`oauth.ts`). `client_id` dan permintaan izin berupa token bertanda tangan, jadi tidak perlu tabel sendiri. Access token berlaku 1 jam; refresh token 30 hari dan sekali pakai.
- **x-api-key (`key`)** untuk Claude Code dan alat developer: dibuat di menu, ditampilkan sekali, dikirim di header `X-Api-Key` (atau `Authorization: Bearer`).

**Izin.** Setiap sambungan bisa membaca semua data. Yang boleh diubah dipilih Owner per data, memakai pilihan yang sama dengan API integrasi (`api-keys/modules.ts`, kolom `access`); tanpa pilihan, AI hanya membaca. Selain tool baca milik luma-mcp, backend menambahkan tool sendiri di `/mcp` (`tools.ts`):

| Tool | Fungsi | Tampil bila |
|---|---|---|
| `luma_api_endpoints` | Alamat API yang boleh dipakai, isiannya, dan izinnya (`api-keys/endpoints.ts`) | Selalu |
| `luma_api_read` | GET satu alamat API | Selalu |
| `luma_content_evaluation` | Evaluasi hasil postingan, sama dengan yang dipakai AI Luma sebelum membuat konten (`marketing-contents/evaluation.ts`): per cabang, platform, dan postingan/Story, postingan terukur 90 hari (umur ≥ 24 jam, maks 40) urut interaksi lalu jangkauan, perintah evaluasi AI Luma persis (`luma_prompt`), dan evaluasi terakhir yang ditulis AI Luma. Filter `company_id`, `platform` | Selalu |
| `luma_api_write` | POST, PUT, PATCH, DELETE satu alamat API | Ada data yang boleh diubah |
| `luma_preview_images` | Menggambar SVG buatan AI dan mengembalikan gambarnya, tanpa disimpan | Pemasaran boleh diubah |
| `luma_post_images` | Menggambar SVG lalu menjadwalkannya sebagai postingan, slide, atau Story. Tidak memakai pembuat gambar AI. `publish_at` wajib | Pemasaran boleh diubah |
| `luma_content_requests` | Konten yang menunggu dibuat AI ini, lengkap dengan brief, momen, hasil postingan sebelumnya, dan gambar contoh gaya | Pemasaran boleh diubah |
| `luma_submit_content` | Mengirim gambar (SVG) dan caption satu permintaan | Pemasaran boleh diubah |

Tool itu memanggil `/api` backend ini sendiri dengan tiket 60 detik yang tidak pernah keluar, jadi izin, validasi, dan batas 120 permintaan per menit sama dengan API integrasi. Perubahannya tercatat sebagai `AI: <nama sambungan>`. Font untuk SVG ada di `assets/fonts` (Inter dan Gochi Hand); `<image>` hanya menerima file yang sudah ada di Luma.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/mcp-connections` | `url` (alamat MCP, null bila server belum lengkap), `modules` yang bisa dipilih, dan `connections` milik usaha ini. Khusus Owner, begitu juga yang di bawah |
| POST | `/api/mcp-connections` | Buat key `{ "name", "modules"?: { "marketing": "write" } }`. Key utuh hanya ada di respons ini |
| PUT | `/api/mcp-connections/:id/access` | Ganti izin `{ "modules" }`, langsung berlaku tanpa menyambungkan ulang |
| PUT | `/api/mcp-connections/:id/callback` | `{ "url", "token" }` dari pemicu API tugas terjadwal Claude; `url` kosong = tidak dipanggil lagi. Token disimpan terenkripsi |
| DELETE | `/api/mcp-connections/:id` | Putuskan sambungan, langsung berlaku |
| GET | `/api/mcp-connections/authorization?request=` | Nama dan alamat aplikasi AI yang minta izin, untuk halaman Izinkan |
| POST | `/api/mcp-connections/authorization` | `{ "request", "allow": true/false, "modules"? }` → `redirect_url` untuk kembali ke aplikasi AI |
| POST | `/mcp` | Pesan MCP (Streamable HTTP tanpa sesi): tool backend dijawab di sini, sisanya diteruskan ke luma-mcp |
| GET | `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server` | Petunjuk login untuk aplikasi AI |
| POST / GET / POST | `/oauth/register`, `/oauth/authorize`, `/oauth/token` | Pendaftaran aplikasi, permintaan izin (membuka `FRONTEND_URL/hubungkan-ai`), dan penukaran token |

**Konten dibuat AI milik Owner.** Buat Konten dan Jadwal Tayang menerima `mcp_connection_id` (kosong = AI Luma; video selalu AI Luma). Kontennya menunggu dengan status `queued`, dan worker `marketing-content-maker` memanggil AI itu (`clients/claude-routine.ts`) sekali untuk semua permintaan yang terkumpul. AI mengambil bahannya lewat `luma_content_requests` dan mengirim hasilnya lewat `luma_submit_content`; sesudah itu alurnya sama dengan konten buatan AI Luma. Sambungan tanpa alamat panggilan menunggu Owner mengetik `/agent-luma-konten` di chat AI-nya (juga tersedia sebagai prompt MCP). AI Luma mengambil alih bila panggilannya gagal, 2 jam tanpa hasil, atau 45 menit tanpa hasil saat jam tayangnya kurang dari 3 jam lagi; sebabnya ada di `callback_error`.

**Konten manual.** `is_manual: true` membuat kontennya menunggu gambar dari pengguna: brief-nya disalin ke AI mana saja (`GET /marketing-contents/:id/brief`), lalu hasilnya diunggah (`POST /marketing-contents/:id/result`). Konten yang gagal dibuat AI bisa diselesaikan dengan cara yang sama. AI Luma mengambil alih sejam sebelum tayang; konten tanpa waktu tayang menunggu sampai diunggah.

Error 401 dari luma-mcp (key backend salah) dikembalikan sebagai **502**, supaya aplikasi AI tidak mengira login Luma habis. Domain backend harus meneruskan `/mcp`, `/oauth`, dan `/.well-known` ke backend, bukan hanya `/api`.

## API integrasi (`x-api-key`)

Owner membuat key di halaman Profil supaya aplikasi luar (aplikasi khusus milik customer, atau sistem mitra) bisa memakai endpoint `/api` yang sama dengan web. Kirim key di header `X-Api-Key`, tanpa `Authorization`. Dokumentasi untuk developer luar ada di frontend, `/dokumentasi-api`.

- Tersimpan di `mcp_connections` dengan `type = 'api'`, sebagai hash. Key MCP tidak laku di `/api`, dan key API tidak laku di `/mcp`.
- `access` di tabel itu berisi `modules` (`read` atau `write` per data) dan `branch_ids` (null = semua cabang).
- Data yang bisa dibuka terdaftar di `api-keys/modules.ts`. **Route yang tidak didaftarkan selalu ditolak (403)**: login dan profil, role, pembuatan key, kunci Midtrans, AI Connect, Chat AI, dokumen lepas, notifikasi, dan bantuan. Metode Pembayaran, Cabang & Dashboard, dan Karyawan hanya bisa dibaca.
- Key diperlakukan seperti karyawan: aturan `requireMenu` dan cabang tetap berlaku, dan key tidak pernah dianggap Owner. Karena itu controller mengirim `req.user!` apa adanya ke service.
- **Key uji coba** (`test: true`, berawalan `luma_test_`) hanya membuka usaha contoh, satu untuk tiap Owner (`services/sandbox`). Datanya di tabel yang sama dengan `owner_id` hasil hitungan dari Owner aslinya (`sandboxOwnerId`), tanpa akun login. Pembayaran memakai `clients/midtrans-simulator.ts` dan lunas saat `check-payment` dipanggil; AI dan sosial media tidak tersambung. Model baru yang punya `owner_id` otomatis ikut terhapus saat datanya disalin ulang.
- **Isi usaha contoh** adalah salinan sebagian usaha asli dengan id baru: paling banyak 3 cabang, 20 produk, dan 5 karyawan (`sandbox/selection.ts`). Produknya dipilih supaya tiap kategori, promo, stok menipis, produk berbahan, dan produk terlaris terwakili; kategori, promo, dan bahan ikut hanya kalau dipakai produk itu. Harga modal, data pribadi karyawan, penjualan, dan belanja diganti data karangan. Kunci Midtrans, akun sosial media, dan key tidak pernah disalin. Usaha yang belum punya produk mendapat data karangan (`sandbox/sample-data.ts`).
- Batasnya 120 permintaan per menit per key; lebih dari itu **429** dengan header `Retry-After`. Perubahannya tercatat sebagai `API: <nama key>` di `created_by` dan `updated_by`.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/api-keys` | `keys` milik usaha ini, `modules` yang bisa dipilih, dan `requests_per_minute`. Khusus Owner, begitu juga yang di bawah |
| POST | `/api/api-keys` | Buat key `{ "name", "modules": { "products": "read", "transactions": "write" }, "branch_ids"?, "expires_in_days"?, "test"? }`. Key utuh hanya ada di respons ini |
| DELETE | `/api/api-keys/:id` | Cabut key, langsung berlaku |
| POST | `/api/api-keys/sandbox/reset` | Menyalin ulang usaha contoh dari usaha asli yang terbaru. Perubahan lewat key uji coba hilang dan id-nya berganti |

## Akun Sosial Media (`/api/marketing-social-accounts`)

Akun Instagram, Facebook (Halaman), dan TikTok tempat konten pemasaran ditayangkan. Satu bisnis boleh punya banyak akun per platform. Platform-nya dari `flex_params` (`type_param = SOCIAL_PLATFORMS`), jadi platform baru cukup ditambah sebagai data; yang belum punya client di `src/clients/social-media.ts` hanya bisa memakai cara tayang manual.

- **Tanpa password:** yang disimpan token dari login resmi (OAuth), terenkripsi dengan `ENCRYPTION_KEY`, dan tidak pernah ikut di response.
- **Create & update mengetes koneksi** ke platform di dalam transaksi. Token ditolak atau tanpa akses = **rollback**, tidak ada yang tersimpan. Akun manual dan akun nonaktif tidak dites.
- **`is_active = false`** = akun diabaikan saat posting otomatis (lihat `findPostableSocialAccounts`).
- **Auto-refresh token:** worker `social-token-refresh` (tiap 15 menit) memperpanjang token sebelum habis: TikTok 2 jam sebelumnya, Instagram & Facebook 7 hari sebelumnya. Gagal = status `expired` dan alasannya di `last_error`. Butuh `TIKTOK_CLIENT_KEY/SECRET` (TikTok) dan `META_APP_ID/SECRET` (Facebook); Instagram tanpa secret.
- Create, update, delete, dan cek koneksi hanya untuk **Owner**; karyawan bisa melihat daftar.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/marketing-social-accounts` | Daftar (filter, sort, `search`, pagination) + `count_by_platform`, `count_needs_attention` |
| GET | `/api/marketing-social-accounts/:id` | Detail |
| POST | `/api/marketing-social-accounts` | `{ platform_id, access_token, refresh_token?, token_expires_at?, is_active? }` (otomatis) atau `{ platform_id, publish_mode: "manual", account_name, username? }` |
| PUT | `/api/marketing-social-accounts/:id` | Ubah `is_active`, `publish_mode`, token, atau nama (akun manual) |
| DELETE | `/api/marketing-social-accounts/:id` | Putuskan (hapus lunak, `deleted_by` terisi) |
| POST | `/api/marketing-social-accounts/:id/check` | Tes ulang koneksi; hasilnya (berhasil/gagal) disimpan ke `status` & `last_error` |
| GET | `/api/marketing-social-accounts/platforms` | Platform aktif + `can_connect` (tombol Hubungkan/OAuth siap) & `can_auto_post` |
| GET | `/api/marketing-social-accounts/oauth/:platform_id/start` | Link halaman login resmi platform (dibuka FE di popup) |
| GET | `/api/marketing-social-accounts/oauth/:platform/callback` | Tujuan redirect platform (tanpa token Luma, siapa yang menghubungkan dibaca dari `state` bertanda tangan 10 menit). Menukar code jadi token 60 hari, tes koneksi, simpan (atau perbarui akun yang sama), lalu mengirim hasil ke FE dan menutup popup |

**Tombol "Hubungkan" (login resmi):** pengguna login dengan username & password di halaman platform sendiri (popup di browser pengguna, bukan browser di server), klik "Izinkan", dan akun tersimpan otomatis. Isi `OAUTH_REDIRECT_BASE_URL` (alamat publik HTTPS backend) dan `FRONTEND_URL`, lalu per platform:

| Platform | Isi di `.env` | Daftarkan redirect URI ini di aplikasinya | Catatan |
|---|---|---|---|
| Instagram | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` (produk Instagram > API setup with Instagram login) | `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/instagram/callback` | Satu login = satu akun profesional |
| Facebook | `META_APP_ID`, `META_APP_SECRET` | `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/facebook/callback` (Facebook Login > Valid OAuth Redirect URIs) | Pengguna mencentang Halaman di dialog Facebook; **setiap Halaman yang dicentang jadi satu akun**. Token Halaman tidak pernah habis |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/tiktok/callback` (Login Kit > Redirect URI) | Aktifkan scope `user.info.basic`, `video.upload`, `video.publish`. Sebelum lolos audit, posting hanya private |

Semua akun hasil satu kali login dites dan disimpan dalam satu transaksi: satu gagal = semuanya di-rollback. Selama aplikasi dalam mode development, hanya akun tester/developer yang bisa login.

## Pemasaran per cabang

Brief, folder & aset, akun sosial media, konten, jadwal, tayang, dan kategori konten buatan bisnis masing-masing milik **satu cabang** (`company_id`). Kategori bawaan Luma tetap tersedia di semua cabang.

- Membuat brief, folder, kategori, atau akun: kirim `company_id` (kosong = Pusat). Cabang tidak bisa diubah setelah dibuat. Tombol Hubungkan: `GET /marketing-social-accounts/oauth/:platform_id/start?company_id=`.
- Aset mengikuti cabang foldernya; konten & jadwal mengikuti cabang brief-nya, dan hanya bisa memakai akun, kategori, referensi, dan produk dari cabang itu.
- Semua daftar menerima `?company_id=`; tanpa itu isinya semua cabang yang boleh dibuka peminta. Nama brief, nama folder, nama kategori, dan akun sosial media unik per cabang.

## Slide dan Story (`/api/marketing-contents`)

`media_type` konten: `image`, `carousel` (slide), `story`, atau `video`. Slide dan Story diposting otomatis ke Instagram dan Facebook; akun TikTok otomatis ditolak karena API-nya hanya menerima video dari Luma.

| Method | Endpoint | Fungsi |
|---|---|---|
| POST | `/api/marketing-contents/upload` | Multipart: `images` (1 sampai 10, JPG/PNG/WEBP, maks. 10 MB per gambar), `placement` (`feed` / `story`), `account_ids[]`, `caption?`, `publish_at?`, `company_id?`. Tanpa AI dan tanpa brief, langsung disetujui |
| GET | `/api/marketing-contents/makers` | AI milik Owner yang bisa dipilih sebagai pembuat (`mcp_connection_id`) |
| GET | `/api/marketing-contents/:id/brief` | Perintah siap tempel dan gambar lampirannya, untuk mengerjakan konten ini di AI mana saja |
| POST | `/api/marketing-contents/:id/result` | Multipart: `images` (sebanyak slidenya) dan `caption`, hasil kerja manual |
| POST | `/api/marketing-contents/generate` | Dibuat AI: `media_type: "carousel"` + `slide_count` (3, 4, 5), atau `media_type: "story"`. Jadwal tayang menerima field yang sama |
| POST, PUT | `/api/marketing-schedules` | Konten rutin dibuat AI. `categories: [{category_id} atau {category_name}]` bergantian tiap hari tayang, `prepare_weekly` membuat konten Senin sampai Minggu sejak Sabtu sebelumnya, `with_story` menambah Story bertopik sama 30 menit setelah postingan (Instagram dan Facebook), `facebook_single_image` membuat jadwal slide memakai satu gambar di Facebook |
| POST | `/api/marketing-contents/:id/resume` | Lanjutkan video atau slide yang berhenti di tengah; yang sudah jadi tidak dibuat ulang |

- Unggahan `feed` dengan beberapa gambar menjadi satu postingan slide; `story` menjadi satu konten per gambar, tayang berurutan.
- Gambar disimpan sebagai JPEG. Slide memakai rasio slide pertama (4:5 sampai 1.91:1), Story 9:16; gambar yang rasionya berbeda tetap utuh dengan latar blur.
- Sebelum membuat konten, AI membandingkan hasil postingan 90 hari terakhir cabang itu di platform yang sama (minimal 5 postingan yang sudah punya angka) dan menyimpan 3 pelajarannya di `evaluation`. Data belum cukup atau evaluasi gagal: `evaluation` kosong dan konten tetap dibuat.
- Konten tanpa perintah: idenya mengikuti momen terdekat dari waktu tayang (Ramadhan, Idul Fitri, Natal, Tahun Baru, Imlek, dan lainnya; `marketing-contents/moments.ts`).
- Slide buatan AI: logo asli dari brief hanya tampil di slide terakhir.
- `slides` berisi semua gambar slide; `result_url` berisi sampulnya (salinan slide pertama).

## Audiens (`/api/marketing-audience`)

Siapa audiens akun Instagram dan Facebook usaha ini, dan hasil tiap postingan. Worker `marketing-audience` membaca platform tiap 6 jam per akun (dan langsung setelah akun dihubungkan lewat login) dan menyimpan satu baris per akun per hari di `marketing_audience_snapshots`; hasil postingan 30 hari terakhir disimpan di `marketing_publications.insights`.

| Method | Endpoint | Fungsi |
|---|---|---|
| GET | `/api/marketing-audience` | Semua akun (`?company_id=`): `status`, pengikut dan perubahannya, jangkauan, tayangan, interaksi 28 hari, dan `demographics` (`followers`, `engaged`) per `age`, `gender`, `city`, `country` |
| GET | `/api/marketing-audience/posts` | Postingan yang sudah tayang beserta `insights` (`?company_id=`, `?social_account_id=`, `?search=` di caption, `?category_id=` atau `none`, `?media_type=`, pagination) |
| POST | `/api/marketing-audience/:id/refresh` | Baca ulang satu akun sekarang, paling cepat 5 menit sekali |

- Meta baru memberi demografi setelah akun punya 100 pengikut (`status: "too_small"`). Umur dan gender hanya ada untuk Instagram; Facebook hanya memberi kota dan negara. Demografi hanya ada per akun, tidak per postingan.
- Izin: Instagram `instagram_manage_insights` (Login Terpadu) atau `instagram_business_manage_insights`, Facebook `read_insights`. Akun yang belum memberi izin ditandai `need_permission` dan perlu dihubungkan ulang. Bila login memakai `config_id`, tambahkan izinnya di Konfigurasi dashboard Meta.
- TikTok belum didukung (`unsupported`).

## Brief & Aset (`/api/marketing-briefs`)

Brief brand yang jadi acuan AI saat membuat caption, gambar, dan video. Satu bisnis boleh punya beberapa brief (per brand / lini produk); `is_active = false` = tidak dipakai AI.

- **Brief** (`marketing_briefs`, body JSON): `brand_name` (wajib, unik per cabang), `description`, `selling_points[]`, `tone`, `audience` (`age`, `gender`, `location`, `interests[]`, `problems[]`), `brand_colors[]` (hex), `hashtags[]` (otomatis diawali `#`), `rules` (`allowed_claims[]`, `forbidden_words[]`, `must_mention[]`), `notes`. Brief diubah di baris yang sama; `version` naik setiap isinya berubah (mengaktifkan/menonaktifkan tidak dihitung).
- **Aset** (`marketing_brief_assets`, 1 brief → banyak aset, `multipart/form-data`): `kind` (`logo`, `foto_produk`, `contoh_gaya` = poster brand sendiri yang gayanya ditiru di semua gambar brief ini, maks. 3 terpakai), `name`, `product_id`, gambar di field `file`. Aset baru wajib punya `file` **atau** `product_id` (memakai foto produk itu). File disimpan lewat service documents (tabel `files`, `ref_type = FILE_MARKETING_BRIEF_ASSET`) dan `file_id` + `file_url` disalin ke aset, seperti `photo_id` + `photo_url` di produk. Foto produk yang dipinjam tidak ikut terhapus saat aset dihapus.

| Method | Endpoint | Keterangan |
|---|---|---|
| GET | `/marketing-briefs` | Daftar brief + asetnya (`search`, `filter`, `sort`, `page`, `limit`); ringkasan `count_total`, `count_active` |
| GET | `/marketing-briefs/:id` | Detail brief + aset |
| POST | `/marketing-briefs` | Buat brief |
| PUT | `/marketing-briefs/:id` | Ubah brief (field yang tidak dikirim tidak berubah) |
| DELETE | `/marketing-briefs/:id` | Hapus brief beserta aset & file-nya |
| POST | `/marketing-briefs/:id/assets` | Tambah aset |
| PUT | `/marketing-briefs/:id/assets/:assetId` | Ganti gambar, nama, jenis, urutan (`position`), `is_active`, atau produk (`product_id` kosong = lepas) |
| DELETE | `/marketing-briefs/:id/assets/:assetId` | Hapus aset |

## Panduan setup akun developer (Meta & TikTok)

Supaya tombol **Hubungkan** di Pemasaran → Akun Sosial Media bisa login langsung ke Instagram, Facebook, dan TikTok, **Luma** (bukan tiap toko) harus punya **satu aplikasi Meta** dan **satu aplikasi TikTok**. Didaftarkan sekali oleh pemilik Luma; setiap toko cukup klik Hubungkan dan login dengan akunnya sendiri. Nilai di bawah diisi di `.env` backend Luma (jangan di-commit), lalu restart backend (`npm run dev`).

> Menu di portal Meta & TikTok sering berganti nama. Bila tampilannya berbeda, ikuti halaman resmi di tautan.

**Alamat API & login** tidak ditulis di kode, semuanya dari `.env` (nilai resmi sudah ada di `.env.example`): `META_GRAPH_VERSION`, `META_GRAPH_URL` (Graph API Facebook), `META_DIALOG_URL` (dialog login Facebook / Login Terpadu), `INSTAGRAM_GRAPH_URL`, `INSTAGRAM_OAUTH_URL` dan `INSTAGRAM_TOKEN_URL` (hanya Instagram Login cara lama), serta `TIKTOK_API_URL` (API TikTok) dan `TIKTOK_AUTH_URL` (halaman login TikTok). Bila kosong, request gagal dengan pesan `<NAMA> belum diisi di .env`.

**Instagram lewat Login Terpadu (dashboard Meta versi baru):** use case Instagram → *API setup with Unified login* tidak memberi secret khusus Instagram. Isi `META_INSTAGRAM_CONFIG_ID` dengan **ID Konfigurasi** "Instagram API (Login Terpadu)"; login memakai `META_APP_ID`/`META_APP_SECRET`. Tambahkan izin `pages_show_list` di konfigurasi itu, isi **Domain Aplikasi** (Pengaturan aplikasi → Dasar) dengan domain `OAUTH_REDIRECT_BASE_URL`, dan daftarkan redirect `…/oauth/instagram/callback` di bagian *URL Pengalihan*. `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET` hanya untuk Instagram Login cara lama dan boleh kosong; bila keduanya diisi, Instagram Login yang dipakai. Saat login, pengguna sebaiknya masuk dengan **akun Facebook** yang mengelola Halaman/akun Instagram-nya: bila memilih masuk dengan Instagram, Meta bisa berhenti di Business Suite dan tidak kembali ke Luma.

### Facebook + Instagram (satu aplikasi Meta)

| Langkah | Tautan |
|---|---|
| Daftar sebagai developer Meta | https://developers.facebook.com/ |
| Daftar aplikasi & **Create App** (pilih tipe **Business**) | https://developers.facebook.com/apps/ |
| Business Portfolio (tempat aplikasi & verifikasi bisnis Luma) | https://business.facebook.com/settings |
| Panduan Facebook Login for Business (Halaman FB) | https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/ |
| Panduan Instagram API with Instagram Login (IG) | https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/ |

Langkah di dashboard aplikasi Meta:

1. **Pengaturan aplikasi → Dasar**
   - **ID Aplikasi** → `META_APP_ID`
   - **Kunci Rahasia Aplikasi** (klik Tampilkan) → `META_APP_SECRET`
   - Isi juga **Kategori** (Bisnis dan Halaman), **URL kebijakan privasi**, **Penghapusan data pengguna**, dan **App icon** (1024×1024): wajib sebelum aplikasi diterbitkan. ID/rahasia aplikasi **Threads** tidak dipakai.
2. **Instagram** — Dasbor → *Sesuaikan kasus penggunaan* **Kelola pesan & konten di Instagram** → **API setup with Instagram login**
   - **Instagram app ID** → `INSTAGRAM_APP_ID` (berbeda dari Meta App ID)
   - **Instagram app secret** → `INSTAGRAM_APP_SECRET`
   - Izin: `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_insights`
   - Redirect URL: `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/instagram/callback`
3. **Facebook (Halaman)** — Dasbor → *Sesuaikan kasus penggunaan* **Kelola semua hal di Halaman Anda**
   - Izin: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `read_insights`
   - **Facebook Login for Business → Pengaturan → URI Pengalihan OAuth yang Valid**: `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/facebook/callback`
   - Bila Facebook menolak login karena izin/scope tidak valid: **Facebook Login for Business → Konfigurasi → Buat konfigurasi** (jenis *Token akses pengguna*, izin di atas), lalu isi ID-nya ke `META_LOGIN_CONFIG_ID`
4. **Peran aplikasi → Peran**: akun Facebook pembuat aplikasi otomatis Admin. Tambahkan akun IG yang diuji sebagai **Penguji Instagram**, lalu terima undangannya di aplikasi Instagram (Pengaturan → Aplikasi dan situs web → Undangan penguji). Akun IG harus **akun profesional** (Bisnis/Kreator).
5. Use case lain yang ikut terpilih (iklan, WhatsApp, Threads, Audience Network, dll.) tidak dipakai Luma: biarkan saja.

### TikTok

| Langkah | Tautan |
|---|---|
| Daftar developer TikTok | https://developers.tiktok.com/ |
| Kelola aplikasi (**Manage apps → Connect an app**) | https://developers.tiktok.com/apps/ |
| Panduan Login Kit (web) | https://developers.tiktok.com/doc/login-kit-web |
| Panduan Content Posting API | https://developers.tiktok.com/doc/content-posting-api-get-started |

Langkah di aplikasi TikTok:

1. Isi nama, ikon, deskripsi, kategori, URL website, kebijakan privasi, dan syarat layanan Luma.
2. Tambahkan produk **Login Kit** dan **Content Posting API** (aktifkan Direct Post); scope: `user.info.basic`, `video.upload`, `video.publish`.
3. **Login Kit → Redirect URI**: `<OAUTH_REDIRECT_BASE_URL>/api/marketing-social-accounts/oauth/tiktok/callback`
4. **Client key** → `TIKTOK_CLIENT_KEY`, **Client secret** → `TIKTOK_CLIENT_SECRET`
5. Untuk uji sebelum disetujui: pakai **Sandbox** dan tambahkan akun TikTok penguji sebagai target user. Sebelum lolos audit, posting dari API hanya bisa **private**.

### `OAUTH_REDIRECT_BASE_URL`: alamat HTTPS backend Luma

Alamat publik backend Luma yang bisa dibuka platform setelah pengguna login (tanpa `/` di akhir). Kosong = `BASE_URL`.

- **Luma sudah online:** isi domain backend, mis. `https://api.luma.co.id`.
- **Masih di laptop (uji coba):** pasang tunnel lalu jalankan di terminal terpisah:
  ```bash
  curl -L -o /tmp/cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
  sudo dpkg -i /tmp/cloudflared.deb
  cloudflared tunnel --url http://localhost:4000
  ```
  Isi `OAUTH_REDIRECT_BASE_URL` dengan alamat `https://….trycloudflare.com` yang muncul, lalu daftarkan ulang ketiga redirect URI di atas. Alamat ini **berubah setiap tunnel dijalankan ulang**, dan selama berjalan backend Luma di laptop terbuka ke internet (matikan dengan Ctrl+C setelah selesai).

**Uji di lokal tanpa tunnel:**

| Platform | Cara |
|---|---|
| Facebook | Biarkan `OAUTH_REDIRECT_BASE_URL` kosong dan daftarkan `http://localhost:4000/api/marketing-social-accounts/oauth/facebook/callback`; Meta umumnya mengizinkan `localhost` selama aplikasi dalam mode development |
| Instagram | Login langsung butuh HTTPS. Sementara: di *API setup with Instagram login* → **Generate access tokens** untuk akun penguji, lalu di Luma pilih Instagram → **Hubungkan dengan access token (lanjutan)** |
| TikTok | Butuh redirect HTTPS terdaftar: tunggu tunnel/server |

### Membuka untuk semua toko (produksi)

Selama mode development, hanya akun admin/penguji yang bisa login. Supaya setiap toko Luma bisa menghubungkan akunnya:

- **Meta:** **Verifikasi Bisnis** (Business Portfolio; usaha perorangan bisa memakai NIB dari OSS — nama portofolio harus sama dengan dokumen) lalu **App Review** untuk izin di atas (beserta video demo alurnya), kemudian terbitkan aplikasi.
- **TikTok:** ajukan **review aplikasi**, lalu **audit** Content Posting API agar posting tidak lagi private.

Proses ini bisa berminggu-minggu, jadi ajukan sedini mungkin.
