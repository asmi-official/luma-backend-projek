import type { Migration } from '../src/databases/migrator';

/**
 * Transaksi penjualan:
 *   flex_params (TRANSACTION_SOURCE) — asal transaksi. Sekarang hanya LUMA (Kasir); marketplace tinggal ditambah barisnya
 *   transactions                     — satu baris per transaksi
 *   transaction_items                — produk yang dibeli. Nama dan harganya disalin, supaya riwayat tidak ikut berubah
 *                                      saat produknya diedit
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'TRANSACTION_SOURCE', 'LUMA', 'Kasir LUMA',
           '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'LUMA' AND owner_id IS NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id                 UUID PRIMARY KEY,
      transaction_no     VARCHAR(100) NOT NULL,
      source_id          UUID NOT NULL,
      payment_method_id  UUID NOT NULL,
      status             VARCHAR(20) NOT NULL,
      status_note        VARCHAR(255),
      subtotal           NUMERIC(14,2) NOT NULL,
      discount           NUMERIC(14,2) NOT NULL,
      tax                NUMERIC(14,2) NOT NULL,
      total              NUMERIC(14,2) NOT NULL,
      paid_at            TIMESTAMPTZ,
      payment_proof      JSONB,
      company_id         UUID NOT NULL,
      owner_id           UUID NOT NULL,
      user_id            UUID NOT NULL,
      created_by         VARCHAR(255) NOT NULL,
      updated_by         VARCHAR(255) NOT NULL,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS transaction_items (
      id              UUID PRIMARY KEY,
      transaction_id  UUID NOT NULL,
      product_id      UUID NOT NULL,
      product_name    VARCHAR(255) NOT NULL,
      quantity        INTEGER NOT NULL,
      normal_price    NUMERIC(12,2) NOT NULL,
      price           NUMERIC(12,2) NOT NULL,
      cost_price      NUMERIC(12,2) NOT NULL,
      promo_id        UUID,
      owner_id        UUID NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS transactions_source_no_unique ON transactions (owner_id, source_id, transaction_no);
    CREATE INDEX IF NOT EXISTS transactions_owner_created_idx ON transactions (owner_id, created_at);
    CREATE INDEX IF NOT EXISTS transactions_company_created_idx ON transactions (company_id, created_at);
    -- untuk worker yang menyelesaikan QRIS yang belum lunas
    CREATE INDEX IF NOT EXISTS transactions_pending_idx ON transactions (created_at) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS transaction_items_transaction_idx ON transaction_items (transaction_id);
    CREATE INDEX IF NOT EXISTS transaction_items_product_idx ON transaction_items (product_id);
  `);

  const constraints: [table: string, name: string, definition: string][] = [
    ['transactions', 'transactions_source_id_fkey', 'FOREIGN KEY (source_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['transactions', 'transactions_payment_method_id_fkey', 'FOREIGN KEY (payment_method_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['transactions', 'transactions_company_id_fkey', 'FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT'],
    ['transactions', 'transactions_status_check', "CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded'))"],
    ['transaction_items', 'transaction_items_transaction_id_fkey', 'FOREIGN KEY (transaction_id) REFERENCES transactions (id) ON DELETE CASCADE'],
    ['transaction_items', 'transaction_items_product_id_fkey', 'FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT'],
    ['transaction_items', 'transaction_items_quantity_check', 'CHECK (quantity > 0)'],
  ];
  for (const [table, name, definition] of constraints) {
    await context.sequelize.query(`
      DO $$
      BEGIN
        ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition};
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
  }
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS transaction_items;
    DROP TABLE IF EXISTS transactions;
    DELETE FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND owner_id IS NULL;
  `);
};
