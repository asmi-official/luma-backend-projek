import type { Migration } from '../src/databases/migrator';

/**
 * Batas opsional per customer, supaya satu customer tidak memborong seluruh limit promonya. Satuannya sama dengan budget:
 * rupiah, atau jumlah barang gratis. Kosong = tidak dibatasi.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE trade_promos ADD COLUMN IF NOT EXISTS max_per_customer NUMERIC(18, 2) CHECK (max_per_customer > 0)');
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE trade_promos DROP COLUMN IF EXISTS max_per_customer');
};
