import type { Migration } from '../src/databases/migrator';

// value_param = kode e-wallet di Midtrans (huruf besar), logonya di assets/ewallets
const EWALLETS: [code: string, name: string][] = [
  ['GOPAY', 'GoPay'],
  ['SHOPEEPAY', 'ShopeePay'],
  ['OVO', 'OVO'],
  ['DANA', 'DANA'],
];

const SYSTEM_COLUMNS = `'00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()`;

/** Master e-wallet yang didukung Midtrans, dan metode E-Wallet untuk menu Metode Pembayaran. Global untuk semua usaha */
export const up: Migration = async ({ context }) => {
  // sama seperti file_url hasil upload (documents/service)
  const baseUrl = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
  await context.sequelize.query(
    `INSERT INTO flex_params
       (id, type_param, value_param, description, photo_url, user_id, level, active, created_by, updated_by, created_at, updated_at)
     SELECT gen_random_uuid(), 'EWALLET', ewallet.code, ewallet.name, ewallet.photo_url, ${SYSTEM_COLUMNS}
     FROM jsonb_to_recordset(CAST(:ewallets AS jsonb)) AS ewallet (code text, name text, photo_url text)
     WHERE NOT EXISTS (
       SELECT 1 FROM flex_params WHERE type_param = 'EWALLET' AND value_param = ewallet.code AND owner_id IS NULL
     )`,
    {
      replacements: {
        ewallets: JSON.stringify(
          EWALLETS.map(([code, name]) => ({ code, name, photo_url: `${baseUrl}/assets/ewallets/${code.toLowerCase()}.png` }))
        ),
      },
    }
  );
  await context.sequelize.query(
    `INSERT INTO flex_params
       (id, type_param, value_param, description, icon, user_id, level, active, created_by, updated_by, created_at, updated_at)
     SELECT gen_random_uuid(), 'PAYMENT_METHODS', 'E-Wallet', 'GoPay, ShopeePay, dan OVO lewat Midtrans', 'wallet', ${SYSTEM_COLUMNS}
     WHERE NOT EXISTS (
       SELECT 1 FROM flex_params
       WHERE type_param = 'PAYMENT_METHODS' AND owner_id IS NULL AND deleted_at IS NULL
         AND upper(trim(value_param)) IN ('E-WALLET', 'EWALLET', 'E WALLET', 'E_WALLET')
     )`
  );
};

// metode E-Wallet dibiarkan karena bisa sudah dipakai payment_methods dan transaksi
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`DELETE FROM flex_params WHERE type_param = 'EWALLET' AND owner_id IS NULL`);
};
