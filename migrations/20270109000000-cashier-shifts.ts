import type { Migration } from '../src/databases/migrator';

/**
 * Buka dan tutup kasir, untuk mencocokkan uang di laci saat ganti shift atau tutup hari.
 *   cashier_shifts                — satu baris per kasir per shift; closed_at kosong = masih buka
 *   transactions.shift_id         — shift tempat uangnya masuk
 *   transactions.refund_shift_id  — shift yang lacinya mengeluarkan uang saat transaksinya dibatalkan
 * Jumlah yang seharusnya ada di laci tidak disimpan, karena selalu bisa dihitung dari transaksinya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS cashier_shifts (
      id            UUID PRIMARY KEY,
      opening_cash  NUMERIC(14,2) NOT NULL,
      closing_cash  NUMERIC(14,2),
      note          VARCHAR(255),
      opened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      closed_at     TIMESTAMPTZ,
      closed_by     UUID,
      company_id    UUID NOT NULL,
      owner_id      UUID NOT NULL,
      user_id       UUID NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS cashier_shifts_open_unique ON cashier_shifts (company_id, user_id) WHERE closed_at IS NULL;
    CREATE INDEX IF NOT EXISTS cashier_shifts_owner_opened_idx ON cashier_shifts (owner_id, opened_at);

    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS shift_id UUID, ADD COLUMN IF NOT EXISTS refund_shift_id UUID;
    CREATE INDEX IF NOT EXISTS transactions_shift_idx ON transactions (shift_id) WHERE shift_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS transactions_refund_shift_idx ON transactions (refund_shift_id) WHERE refund_shift_id IS NOT NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS transactions_refund_shift_idx;
    DROP INDEX IF EXISTS transactions_shift_idx;
    ALTER TABLE transactions DROP COLUMN IF EXISTS refund_shift_id, DROP COLUMN IF EXISTS shift_id;
    DROP TABLE IF EXISTS cashier_shifts;
  `);
};
