import type { Migration } from '../src/databases/migrator';

const SHARED_MENU = `type_param = 'MENU_APP_LUMA' AND owner_id IS NULL AND deleted_at IS NULL`;
const menuId = (name: string) => `(SELECT id FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${name}' ORDER BY created_at LIMIT 1)`;

/** Cara bayar yang sama di Sales Order dan Purchase Order */
const TERM_COLUMNS = `
  ADD COLUMN IF NOT EXISTS payment_term VARCHAR(10) NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS deposit_amount NUMERIC(18, 2),
  ADD COLUMN IF NOT EXISTS balance_due VARCHAR(20),
  ADD COLUMN IF NOT EXISTS tempo_days INTEGER,
  ADD COLUMN IF NOT EXISTS due_date DATE,
  ADD COLUMN IF NOT EXISTS last_reminded_on DATE,
  ADD COLUMN IF NOT EXISTS credit_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (credit_amount >= 0)`;

const TERM_CHECK = `CHECK (
  (payment_term = 'full' AND deposit_amount IS NULL AND balance_due IS NULL AND tempo_days IS NULL)
  OR (payment_term = 'deposit' AND COALESCE(deposit_amount, 0) > 0 AND balance_due IS NOT DISTINCT FROM 'before_shipping' AND tempo_days IS NULL)
  OR (payment_term IN ('deposit', 'tempo') AND (deposit_amount IS NOT NULL) = (payment_term = 'deposit')
      AND balance_due IS NOT DISTINCT FROM 'after_delivery' AND COALESCE(tempo_days, 0) BETWEEN 1 AND 365)
)`;

// CHECK bawaan CREATE TABLE tidak bernama, jadi dicari dari isinya
const DROP_PAID_CHECK = `
  DO $$ DECLARE found TEXT; BEGIN
    FOR found IN SELECT conname FROM pg_constraint WHERE conrelid = 'purchase_orders'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%paid_at IS NULL%'
    LOOP EXECUTE format('ALTER TABLE purchase_orders DROP CONSTRAINT %I', found); END LOOP;
  END $$;`;

const SHARED_COLUMNS = ['credit_amount', 'last_reminded_on', 'due_date', 'tempo_days', 'balance_due', 'deposit_amount', 'payment_term'];
const SALES_COLUMNS = [
  'deposit_refundable', 'approved_at', 'approved_by', 'change_request', 'change_requested_at', 'started_at', 'due_history', 'deposit_forfeited', 'cancelled_side',
  'ship_override_at', 'ship_override_by', 'ship_override_reason', 'written_off_at', 'written_off_by', 'written_off_reason',
];
const dropColumns = (names: string[]) => names.map((name) => `DROP COLUMN IF EXISTS ${name}`).join(', ');

/**
 * Bayar DP dan tempo. balance_due = kapan sisanya dibayar, tempo_days = berapa hari sesudah semua barang diterima; due_date baru
 * terisi saat itu. credit_amount = potongan tagihan dari return. started_at = pesanannya mulai boleh dikerjakan, yang dulu selalu
 * sama dengan paid_at.
 *
 * transactions.status 'partial' = DP atau pelunasan lewat Midtrans. Uangnya tercatat di sales_order_transfers dan belum penjualan;
 * penjualannya satu transaksi penuh saat SO lunas. return_orders.counted_at = tanggal uang kembali mengurangi penjualan, kosong selama
 * SO-nya belum lunas.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE sales_orders ${TERM_COLUMNS},
      ADD COLUMN IF NOT EXISTS deposit_refundable BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS approved_by VARCHAR(100),
      ADD COLUMN IF NOT EXISTS change_request VARCHAR(500),
      ADD COLUMN IF NOT EXISTS change_requested_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS due_history JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS deposit_forfeited NUMERIC(18, 2) CHECK (deposit_forfeited > 0),
      ADD COLUMN IF NOT EXISTS cancelled_side VARCHAR(10) CHECK (cancelled_side IN ('customer', 'seller')),
      ADD COLUMN IF NOT EXISTS ship_override_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS ship_override_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS ship_override_reason VARCHAR(200),
      ADD COLUMN IF NOT EXISTS written_off_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS written_off_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS written_off_reason VARCHAR(200),
      DROP CONSTRAINT IF EXISTS sales_orders_term_check;
    ALTER TABLE sales_orders ADD CONSTRAINT sales_orders_term_check ${TERM_CHECK};
    UPDATE sales_orders SET started_at = paid_at WHERE started_at IS NULL AND paid_at IS NOT NULL;
    -- tagihan berjalan per customer: batas hutang, DO yang ditahan, dan menu Hutang Piutang
    CREATE INDEX IF NOT EXISTS sales_orders_open_bill_idx ON sales_orders (owner_id, contact_phone)
      WHERE payment_term <> 'full' AND paid_at IS NULL AND written_off_at IS NULL;

    ALTER TABLE sales_order_transfers
      ALTER COLUMN proof_url DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS transaction_id UUID REFERENCES transactions (id) ON DELETE RESTRICT;

    ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
    ALTER TABLE transactions ADD CONSTRAINT transactions_status_check CHECK (status IN ('pending', 'paid', 'partial', 'cancelled', 'refunded'));

    ALTER TABLE return_orders
      ADD COLUMN IF NOT EXISTS offset_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (offset_amount >= 0),
      ADD COLUMN IF NOT EXISTS counted_at TIMESTAMPTZ;
    UPDATE return_orders SET counted_at = finished_at WHERE type = 'sales' AND status = 'done' AND resolution = 'refund' AND counted_at IS NULL;

    CREATE TABLE IF NOT EXISTS customer_credits (
      id            UUID PRIMARY KEY,
      owner_id      UUID NOT NULL,
      phone         VARCHAR(20) NOT NULL,
      customer_name VARCHAR(150) NOT NULL,
      credit_limit  NUMERIC(18, 2) NOT NULL CHECK (credit_limit >= 0),
      tempo_days    INTEGER NOT NULL DEFAULT 14 CHECK (tempo_days BETWEEN 1 AND 365),
      updated_by    VARCHAR(255) NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS customer_credits_owner_phone_unique ON customer_credits (owner_id, phone);

    ALTER TABLE purchase_orders ${TERM_COLUMNS}, DROP CONSTRAINT IF EXISTS purchase_orders_term_check;
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_term_check ${TERM_CHECK};
    -- paid_amount bertambah di setiap pembayaran, paid_at baru terisi saat lunas
    ${DROP_PAID_CHECK}
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_paid_check CHECK (paid_at IS NULL OR paid_amount IS NOT NULL);

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Hutang Piutang', 'Tagihan customer dan hutang ke supplier yang belum lunas',
           user_id, id, 2, true, 'system', 'system', now(), now()
    FROM flex_params WHERE id = ${menuId('SUPPLY CHAIN')} AND ${menuId('Hutang Piutang')} IS NULL;
  `);
};

// DP yang sudah masuk tidak dihapus, hanya kembali menjadi transfer sebagian seperti sebelumnya
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id = ${menuId('Hutang Piutang')};
    DELETE FROM flex_params WHERE ${SHARED_MENU} AND value_param = 'Hutang Piutang';

    ${DROP_PAID_CHECK}
    UPDATE purchase_orders SET paid_at = updated_at, paid_by = COALESCE(paid_by, issued_by) WHERE paid_at IS NULL AND paid_amount IS NOT NULL;
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_check CHECK ((paid_at IS NULL) = (paid_amount IS NULL));
    ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_term_check, ${dropColumns(SHARED_COLUMNS)};
    DROP TABLE IF EXISTS customer_credits;
    ALTER TABLE return_orders DROP COLUMN IF EXISTS counted_at, DROP COLUMN IF EXISTS offset_amount;

    UPDATE transactions SET status = 'cancelled', status_note = 'Bagian dari pembayaran Sales Order' WHERE status = 'partial';
    ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
    ALTER TABLE transactions ADD CONSTRAINT transactions_status_check CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded'));

    ALTER TABLE sales_order_transfers DROP COLUMN IF EXISTS transaction_id;
    UPDATE sales_order_transfers SET proof_url = '' WHERE proof_url IS NULL;
    ALTER TABLE sales_order_transfers ALTER COLUMN proof_url SET NOT NULL;

    UPDATE sales_orders SET status = 'confirmed' WHERE status = 'paid' AND paid_at IS NULL;
    DROP INDEX IF EXISTS sales_orders_open_bill_idx;
    ALTER TABLE sales_orders DROP CONSTRAINT IF EXISTS sales_orders_term_check, ${dropColumns([...SALES_COLUMNS, ...SHARED_COLUMNS])};
  `);
};
