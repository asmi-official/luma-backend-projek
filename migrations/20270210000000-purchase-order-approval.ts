import type { Migration } from '../src/databases/migrator';

/**
 * PO menjadi resmi sesudah supplier menekan Saya Setuju di link-nya. Kolomnya terpisah dari status barang, karena barang
 * tetap bisa diterima walau supplier lupa menekan. check_code dicetak sebagai QR dan sengaja berbeda dari id, yang membuka
 * halaman persetujuannya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE purchase_orders
      ADD COLUMN IF NOT EXISTS check_code UUID NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS approved_by VARCHAR(100),
      ADD COLUMN IF NOT EXISTS change_requested_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS change_requested_by VARCHAR(100),
      ADD COLUMN IF NOT EXISTS change_request VARCHAR(500);
    CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_check_code_unique ON purchase_orders (check_code);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE purchase_orders
      DROP COLUMN IF EXISTS check_code, DROP COLUMN IF EXISTS approved_at, DROP COLUMN IF EXISTS approved_by,
      DROP COLUMN IF EXISTS change_requested_at, DROP COLUMN IF EXISTS change_requested_by, DROP COLUMN IF EXISTS change_request;
  `);
};
