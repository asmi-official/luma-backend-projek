import type { Migration } from '../src/databases/migrator';

/**
 * Sales Order sampai dikirim: dibayar penuh lewat Midtrans atau transfer ke rekening cabang, lalu dikerjakan. Uangnya
 * dicatat di transactions (sales_order_id) supaya masuk Riwayat Transaksi dan laporan penjualan bersama yang lain.
 * buyer_id kosong untuk SO yang dibuat admin, karena customernya tidak perlu akun.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE companies
      ADD COLUMN IF NOT EXISTS bank_name VARCHAR(100),
      ADD COLUMN IF NOT EXISTS bank_account_no VARCHAR(30),
      ADD COLUMN IF NOT EXISTS bank_account_name VARCHAR(150);

    ALTER TABLE sales_orders
      ALTER COLUMN buyer_id DROP NOT NULL,
      ALTER COLUMN address DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS transfer_proof_url TEXT,
      ADD COLUMN IF NOT EXISTS transfer_proof_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS transfer_reject_reason VARCHAR(200),
      ADD COLUMN IF NOT EXISTS invoice_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS invoice_error VARCHAR(255),
      DROP CONSTRAINT IF EXISTS sales_orders_status_check;
    ALTER TABLE sales_orders ADD CONSTRAINT sales_orders_status_check
      CHECK (status IN ('waiting', 'confirmed', 'paid', 'sent', 'rejected', 'cancelled'));

    ALTER TABLE transactions
      ADD COLUMN IF NOT EXISTS sales_order_id UUID REFERENCES sales_orders (id) ON DELETE RESTRICT;
    CREATE INDEX IF NOT EXISTS transactions_sales_order_idx ON transactions (sales_order_id) WHERE sales_order_id IS NOT NULL;

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'TRANSACTION_SOURCE', 'SALES ORDER', 'Sales Order',
           '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'SALES ORDER' AND owner_id IS NULL
    );

    -- tidak aktif, supaya tidak ditawarkan di menu Metode Pembayaran: transfer hanya untuk Sales Order dan diatur di Cabang
    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'PAYMENT_METHODS', 'Transfer Bank', 'Transfer ke rekening cabang, khusus Sales Order',
           '00000000-0000-0000-0000-000000000000', 1, false, 'system', 'system', now(), now()
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params WHERE type_param = 'PAYMENT_METHODS' AND value_param = 'Transfer Bank' AND owner_id IS NULL
    );
  `);
};

// uangnya sudah diterima, jadi transaksinya tetap ada dan hanya dipindah ke asal dan metode yang masih dikenali
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE transactions
    SET source_id = (SELECT id FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'LUMA' AND owner_id IS NULL)
    WHERE source_id IN (SELECT id FROM flex_params WHERE type_param = 'TRANSACTION_SOURCE' AND value_param = 'SALES ORDER' AND owner_id IS NULL);
    UPDATE transactions
    SET payment_method_id = (SELECT id FROM flex_params WHERE type_param = 'PAYMENT_METHODS' AND value_param = 'Tunai' AND owner_id IS NULL LIMIT 1)
    WHERE payment_method_id IN (SELECT id FROM flex_params WHERE type_param = 'PAYMENT_METHODS' AND value_param = 'Transfer Bank' AND owner_id IS NULL);
    DELETE FROM flex_params WHERE owner_id IS NULL
      AND ((type_param = 'TRANSACTION_SOURCE' AND value_param = 'SALES ORDER') OR (type_param = 'PAYMENT_METHODS' AND value_param = 'Transfer Bank'));
    ALTER TABLE transactions DROP COLUMN IF EXISTS sales_order_id;

    UPDATE sales_orders SET status = 'confirmed' WHERE status IN ('paid', 'sent');
    UPDATE sales_orders SET status = 'rejected', rejected_at = cancelled_at WHERE status = 'cancelled';
    UPDATE sales_orders SET address = '-' WHERE address IS NULL;
    UPDATE sales_orders SET buyer_id = owner_id WHERE buyer_id IS NULL;
    ALTER TABLE sales_orders
      DROP CONSTRAINT IF EXISTS sales_orders_status_check,
      DROP COLUMN IF EXISTS invoice_error,
      DROP COLUMN IF EXISTS invoice_sent_at,
      DROP COLUMN IF EXISTS transfer_reject_reason,
      DROP COLUMN IF EXISTS transfer_proof_at,
      DROP COLUMN IF EXISTS transfer_proof_url,
      DROP COLUMN IF EXISTS cancelled_at,
      DROP COLUMN IF EXISTS sent_at,
      DROP COLUMN IF EXISTS paid_at,
      ALTER COLUMN address SET NOT NULL,
      ALTER COLUMN buyer_id SET NOT NULL;
    ALTER TABLE sales_orders ADD CONSTRAINT sales_orders_status_check CHECK (status IN ('waiting', 'confirmed', 'rejected'));

    ALTER TABLE companies
      DROP COLUMN IF EXISTS bank_account_name,
      DROP COLUMN IF EXISTS bank_account_no,
      DROP COLUMN IF EXISTS bank_name;
  `);
};
