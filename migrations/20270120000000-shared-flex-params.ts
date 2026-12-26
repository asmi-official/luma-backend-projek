import type { Migration } from '../src/databases/migrator';

interface SharedParam {
  type_param: string;
  value_param: string;
  description: string;
  level: number;
  header?: string; // value_param induknya, khusus menu
  other_names?: string[]; // nama lain yang dianggap baris yang sama
  icon?: string;
  color_icon?: string;
  color_bg_icon?: string;
}

const menu = (value_param: string, description: string, level = 1, header?: string): SharedParam => ({
  type_param: 'MENU_APP_LUMA', value_param, description, level, header,
});

const MENUS: SharedParam[] = [
  menu('Dashboard', 'Menu utama ringkasan bisnis'),
  menu('TRANSAKSI', 'Grup menu transaksi penjualan'),
  menu('BISNIS', 'Grup menu pengelolaan bisnis'),
  menu('ANALISIS', 'Grup menu analisis dan laporan'),
  menu('PEMASARAN', 'Grup menu pemasaran otomatis (Auto Marketing)'),
  menu('PENGELOLAAN', 'Grup menu pengelolaan karyawan dan cabang'),
  menu('Bantuan & Feedback', 'Menu bantuan dan masukan pengguna'),

  menu('Kasir', 'Menu kasir untuk transaksi penjualan', 2, 'TRANSAKSI'),
  menu('Riwayat Transaksi', 'Menu riwayat transaksi yang sudah terjadi', 2, 'TRANSAKSI'),
  menu('Produk', 'Menu pengelolaan data produk', 2, 'BISNIS'),
  menu('Inventory', 'Menu pengelolaan stok inventory', 2, 'BISNIS'),
  menu('Pengeluaran', 'Menu pencatatan pengeluaran bisnis', 2, 'BISNIS'),
  menu('Data Master', 'Menu pengelolaan data master', 2, 'BISNIS'),
  menu('Luma AI', 'Menu asisten AI untuk analisis bisnis', 2, 'ANALISIS'),
  menu('Brief & Aset', 'Data brand, foto produk, target audiens, dan event untuk konten promosi', 2, 'PEMASARAN'),
  menu('Pustaka Aset', 'Folder gambar dan video yang bisa dipilih sebagai referensi gaya konten AI', 2, 'PEMASARAN'),
  menu('Konten', 'Konten promosi buatan AI yang menunggu persetujuan pemilik', 2, 'PEMASARAN'),
  menu('Kategori Konten', 'Kategori caption konten AI. Role dengan menu ini boleh membuat dan mengubah kategori', 2, 'PEMASARAN'),
  menu('Jadwal Tayang', 'Jadwal tayang konten yang sudah disetujui', 2, 'PEMASARAN'),
  menu('Audiens', 'Umur, gender, dan daerah audiens, serta hasil tiap konten', 2, 'PEMASARAN'),
  menu('Akun Sosial Media', 'Hubungkan akun Instagram, Facebook, dan TikTok untuk menayangkan konten', 2, 'PEMASARAN'),
  menu('Karyawan', 'Menu pengelolaan data karyawan', 2, 'PENGELOLAAN'),
  menu('Cabang', 'Menu pengelolaan data cabang', 2, 'PENGELOLAAN'),

  menu('Kategori', 'Menu pengelolaan kategori produk', 3, 'Data Master'),
  menu('Role Pengguna', 'Menu pengelolaan role pengguna', 3, 'Data Master'),
  menu('Metode Pembayaran', 'Menu pengelolaan metode pembayaran', 3, 'Data Master'),
  { ...menu('Event Promo', 'Menu pengelolaan event promo', 3, 'Data Master'), other_names: ['Event & Promo'] },
  menu('AI Connect', 'Hubungkan akun AI (Gemini) untuk teks, gambar, dan video', 3, 'Luma AI'),
];

const master = (type_param: string, value_param: string, description: string, look: Partial<SharedParam> = {}): SharedParam => ({
  type_param, value_param, description, level: 1, ...look,
});

const MASTERS: SharedParam[] = [
  master('PAYMENT_METHODS', 'Tunai', 'Pembayaran langsung secara tunai', { icon: 'banknote', color_icon: '#1fa971', color_bg_icon: '#e6f7f0' }),
  master('PAYMENT_METHODS', 'QRIS', 'Scan QR semua e-wallet & bank', { icon: 'qr-code', color_icon: '#299b9b', color_bg_icon: '#eaf7f7' }),
  master('PAYMENT_METHODS', 'Virtual Account', 'Transfer via VA bank BCA, BNI, BRI, Mandiri', {
    icon: 'landmark', color_icon: '#d1293d', color_bg_icon: '#fdecef', other_names: ['VA', 'VIRTUAL_ACCOUNT'],
  }),
  master('SOCIAL_PLATFORMS', 'Instagram', 'Akun Bisnis atau Kreator yang terhubung ke Halaman Facebook', {
    icon: 'camera', color_icon: '#c13584', color_bg_icon: '#fbeaf3',
  }),
  master('SOCIAL_PLATFORMS', 'Facebook', 'Halaman Facebook bisnismu, bisa lebih dari satu halaman', {
    icon: 'thumbs-up', color_icon: '#1877f2', color_bg_icon: '#e8f1fe',
  }),
  master('SOCIAL_PLATFORMS', 'TikTok', 'Sebelum izin TikTok disetujui, video disiapkan untuk diunggah manual', {
    icon: 'music-2', color_icon: '#20242d', color_bg_icon: '#f1f2f4',
  }),
  // sama seperti seed 20261206010000, yang dilewati di database tanpa menu PEMASARAN
  master('CONTENT_FORMATS', '1080x1080', 'Feed 1:1'),
  master('CONTENT_FORMATS', '1080x1350', 'Feed 4:5'),
  master('CONTENT_FORMATS', '1080x1920', 'Story / Reels 9:16'),
  master('CONTENT_CATEGORIES', 'Formal', 'Bahasa Indonesia baku dan sopan, tanpa bahasa gaul dan tanpa emoji. Cocok untuk pengumuman resmi.'),
  master('CONTENT_CATEGORIES', 'Santai', 'Bahasa akrab sehari-hari dengan kalimat pendek, boleh 1-3 emoji yang relevan.'),
  master('CONTENT_CATEGORIES', 'Promo', 'Fokus pada penawaran (harga, diskon, batas waktu) dan tutup dengan ajakan membeli yang jelas.'),
  master('CONTENT_CATEGORIES', 'Edukasi', 'Beri tips atau penjelasan yang bermanfaat dan informatif, ajakan membeli cukup halus di akhir.'),
  master('CONTENT_CATEGORIES', 'Ucapan', 'Ucapan momen atau hari raya yang hangat dan tulus, tidak berjualan secara langsung.'),
];

/**
 * Data bersama milik Luma (tanpa owner_id) yang dulu dibuat dengan tangan di dev: menu, metode pembayaran, dan
 * platform sosial media. Yang sudah ada dibiarkan apa adanya; data milik usaha tidak disentuh.
 */
export const up: Migration = async ({ context }) => {
  // per tingkat, supaya induk sebuah menu sudah ada saat menunya dibuat
  for (const level of [1, 2, 3]) {
    const rows = [...MENUS, ...MASTERS]
      .filter((row) => row.level === level)
      .map((row, position) => ({ ...row, position, names: [row.value_param, ...(row.other_names ?? [])].map((name) => name.toUpperCase()) }));
    await context.sequelize.query(
      `INSERT INTO flex_params
         (id, type_param, value_param, description, header_id, icon, color_icon, color_bg_icon,
          user_id, level, active, created_by, updated_by, created_at, updated_at)
       SELECT gen_random_uuid(), item.type_param, item.value_param, item.description, header.id, item.icon, item.color_icon, item.color_bg_icon,
              '00000000-0000-0000-0000-000000000000', item.level, true, 'system', 'system',
              -- platform ditampilkan urut waktu dibuat
              now() + item.position * interval '1 millisecond', now()
       FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS item (
         type_param text, value_param text, description text, level int, header text, names jsonb,
         icon text, color_icon text, color_bg_icon text, position int
       )
       LEFT JOIN LATERAL (
         SELECT id FROM flex_params
         WHERE type_param = item.type_param AND value_param = item.header AND owner_id IS NULL AND deleted_at IS NULL
         ORDER BY created_at LIMIT 1
       ) header ON true
       WHERE NOT EXISTS (
         SELECT 1 FROM flex_params existing
         WHERE existing.type_param = item.type_param AND existing.owner_id IS NULL AND existing.deleted_at IS NULL
           AND jsonb_exists(item.names, upper(trim(existing.value_param)))
       )`,
      { replacements: { rows: JSON.stringify(rows) } }
    );
  }
};

// dibiarkan: barisnya bisa sudah dipakai role, metode pembayaran, akun sosial media, dan konten
export const down: Migration = async () => {};
