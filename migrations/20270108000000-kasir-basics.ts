import type { Migration } from '../src/databases/migrator';

/**
 * Pajak diatur Owner per cabang (sebelumnya PPN 10% untuk semua), uang tunai yang diterima dicatat, dan transaksi lunas
 * bisa dibatalkan. Cabang yang sudah ada mulai dari 0% sampai Owner mengisinya sendiri.
 * Tarifnya disalin ke transaksi, supaya struk lama tidak ikut berubah saat tarif cabangnya diganti.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
    ALTER TABLE transactions
      ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS cash_received NUMERIC(14,2),
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refunded_by UUID;

    UPDATE transactions SET tax_rate = 10 WHERE tax > 0;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE transactions
      DROP COLUMN IF EXISTS refunded_by, DROP COLUMN IF EXISTS refunded_at,
      DROP COLUMN IF EXISTS cash_received, DROP COLUMN IF EXISTS tax_rate;
    ALTER TABLE companies DROP COLUMN IF EXISTS tax_rate;
  `);
};
