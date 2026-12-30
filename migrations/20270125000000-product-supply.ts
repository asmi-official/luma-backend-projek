import type { Migration } from '../src/databases/migrator';

/**
 * Isian produk untuk pesanan usaha lain: harga partai, minimal order, dan lama pengerjaan dalam hari. Kosong berarti
 * belum diisi, seperti semua produk yang sudah ada.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS bulk_price DECIMAL(12, 2),
      ADD COLUMN IF NOT EXISTS min_order INTEGER,
      ADD COLUMN IF NOT EXISTS lead_time_days INTEGER;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE products
      DROP COLUMN IF EXISTS lead_time_days,
      DROP COLUMN IF EXISTS min_order,
      DROP COLUMN IF EXISTS bulk_price;
  `);
};
