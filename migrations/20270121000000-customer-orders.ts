import type { Migration } from '../src/databases/migrator';

/**
 * Pesanan pelanggan dari menu QR disimpan sebagai transaksi biasa dengan asal QR MENU, ditambah nama dan nomor WhatsApp
 * pemesannya, dan hasil pengiriman invoice otomatisnya. Transaksi Kasir membiarkan semuanya kosong.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE transactions
      ADD COLUMN IF NOT EXISTS customer_name VARCHAR(100),
      ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(20),
      ADD COLUMN IF NOT EXISTS invoice_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS invoice_error VARCHAR(255);

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'TRANSACTION_SOURCE', 'QR MENU', 'Pesanan QR Menu',
           '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'QR MENU' AND owner_id IS NULL
    );
  `);
};

// transaksi yang sudah terlanjur masuk dipindah ke asal LUMA, karena baris asalnya tidak bisa dihapus selama masih dipakai
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE transactions
    SET source_id = (SELECT id FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'LUMA' AND owner_id IS NULL)
    WHERE source_id IN (SELECT id FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'QR MENU' AND owner_id IS NULL);
    DELETE FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'QR MENU' AND owner_id IS NULL;
    ALTER TABLE transactions
      DROP COLUMN IF EXISTS invoice_error,
      DROP COLUMN IF EXISTS invoice_sent_at,
      DROP COLUMN IF EXISTS customer_phone,
      DROP COLUMN IF EXISTS customer_name;
  `);
};
