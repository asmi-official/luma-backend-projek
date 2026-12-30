import type { Migration } from '../src/databases/migrator';

/**
 * Credit note: potongan untuk customer yang invoice-nya sudah disetujui (harga kemahalan, potongan menyusul, atau biaya yang
 * ditalangi customer). Hanya uang, stok tidak berubah.
 *
 * Sesudah customer setuju: bill_amount memotong sisa tagihan SO-nya (masuk sales_orders.credit_amount, sama dengan return).
 * Selebihnya disimpan jadi saldo (balance_amount) untuk SO customer itu berikutnya, atau ditransfer (transfer_amount).
 * sales_orders.note_amount = semua credit note yang disetujui untuk SO itu, supaya uang return memakai harga sesudah dipotong.
 *
 * credit_note_uses: saldo yang dipakai SO lain. sales_orders.balance_amount sudah dikurangkan dari total-nya, sama dengan
 * discount_amount. SO yang ditolak atau batal mengembalikan saldonya tanpa menghapus barisnya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS note_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (note_amount >= 0);
    ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS balance_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (balance_amount >= 0);

    CREATE TABLE IF NOT EXISTS credit_notes (
      id               UUID PRIMARY KEY,
      note_no          VARCHAR(100) NOT NULL,
      status           VARCHAR(20) NOT NULL CHECK (status IN ('review', 'proposed', 'revising', 'transfer', 'balance', 'done', 'cancelled')),
      type             VARCHAR(10) NOT NULL CHECK (type IN ('price', 'discount', 'cost')),
      sales_order_id   UUID NOT NULL REFERENCES sales_orders (id) ON DELETE RESTRICT,
      customer_name    VARCHAR(255) NOT NULL,
      contact_name     VARCHAR(255) NOT NULL,
      customer_phone   VARCHAR(30) NOT NULL,
      items            JSONB NOT NULL DEFAULT '[]',
      amount           NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      excess_use       VARCHAR(10) CHECK (excess_use IN ('balance', 'transfer')),
      bill_amount      NUMERIC(18, 2) NOT NULL DEFAULT 0,
      balance_amount   NUMERIC(18, 2) NOT NULL DEFAULT 0,
      transfer_amount  NUMERIC(18, 2) NOT NULL DEFAULT 0,
      description      VARCHAR(300) NOT NULL,
      refund_account   VARCHAR(150),
      transfer_proof_url TEXT,
      transferred_at   TIMESTAMPTZ,
      transferred_by   VARCHAR(100),
      issued_by        VARCHAR(100) NOT NULL,
      history          JSONB NOT NULL DEFAULT '[]',
      allowed_at       TIMESTAMPTZ,
      allowed_by       VARCHAR(100),
      approved_at      TIMESTAMPTZ,
      approved_by      VARCHAR(100),
      cancelled_at     TIMESTAMPTZ,
      cancelled_by     VARCHAR(100),
      cancel_reason    VARCHAR(200),
      document_sent_at TIMESTAMPTZ,
      check_code       UUID NOT NULL DEFAULT gen_random_uuid(),
      company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS credit_notes_owner_idx ON credit_notes (owner_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS credit_notes_sales_order_idx ON credit_notes (sales_order_id);
    CREATE INDEX IF NOT EXISTS credit_notes_balance_idx ON credit_notes (owner_id, company_id, customer_phone) WHERE status = 'balance';
    CREATE UNIQUE INDEX IF NOT EXISTS credit_notes_check_code_idx ON credit_notes (check_code);

    CREATE TABLE IF NOT EXISTS credit_note_uses (
      id             UUID PRIMARY KEY,
      credit_note_id UUID NOT NULL REFERENCES credit_notes (id) ON DELETE CASCADE,
      sales_order_id UUID NOT NULL REFERENCES sales_orders (id) ON DELETE RESTRICT,
      amount         NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      owner_id       UUID NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS credit_note_uses_note_idx ON credit_note_uses (credit_note_id);
    CREATE INDEX IF NOT EXISTS credit_note_uses_order_idx ON credit_note_uses (sales_order_id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS credit_note_uses;
    DROP TABLE IF EXISTS credit_notes;
    ALTER TABLE sales_orders DROP COLUMN IF EXISTS balance_amount;
    ALTER TABLE sales_orders DROP COLUMN IF EXISTS note_amount;
  `);
};
