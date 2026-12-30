import type { Migration } from '../src/databases/migrator';

/**
 * Bukti pembayaran PO yang dikirim ke supplier untuk dicek: received_at = uangnya sudah masuk, denied_at = belum. Satu baris per
 * pembayaran, menunjuk ke catatannya di Pengeluaran. Terpisah dari purchase_orders karena satu PO bisa dibayar lebih dari sekali.
 * auto_confirm_at = batas supplier menjawab, 3 hari sejak bukti pertama kali terkirim; lewat dari itu dianggap diterima, dengan
 * received_by kosong.
 *
 * bill_total dan paid_total disalin saat dibayar, supaya dokumennya tidak ikut berubah oleh pembayaran berikutnya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS purchase_payments (
      id                UUID PRIMARY KEY,
      purchase_order_id UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
      purchase_id       UUID NOT NULL REFERENCES purchases (id) ON DELETE CASCADE,
      kind              VARCHAR(20) NOT NULL DEFAULT 'full' CHECK (kind IN ('full', 'deposit', 'final')),
      amount            NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
      bill_total        NUMERIC(14, 2) NOT NULL,
      paid_total        NUMERIC(14, 2) NOT NULL,
      paid_date         DATE NOT NULL,
      proof_url         TEXT NOT NULL,
      recorded_by       VARCHAR(255) NOT NULL,
      check_code        UUID NOT NULL DEFAULT gen_random_uuid(),
      sent_at           TIMESTAMPTZ,
      auto_confirm_at   TIMESTAMPTZ,
      reminded_at       TIMESTAMPTZ,
      received_at       TIMESTAMPTZ,
      received_by       VARCHAR(100),
      denied_at         TIMESTAMPTZ,
      denied_by         VARCHAR(100),
      denied_note       VARCHAR(500),
      cancelled_at      TIMESTAMPTZ,
      cancelled_by      VARCHAR(255),
      cancel_reason     VARCHAR(200),
      owner_id          UUID NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (received_at IS NULL OR cancelled_at IS NULL)
    );
    CREATE INDEX IF NOT EXISTS purchase_payments_order_idx ON purchase_payments (purchase_order_id);
    CREATE INDEX IF NOT EXISTS purchase_payments_unanswered_idx ON purchase_payments (auto_confirm_at) WHERE received_at IS NULL AND auto_confirm_at IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS purchase_payments_check_code_unique ON purchase_payments (check_code);

    -- PO yang sudah dibayar sebelum ini juga bisa dikirimkan buktinya
    INSERT INTO purchase_payments (id, purchase_order_id, purchase_id, amount, bill_total, paid_total, paid_date, proof_url, recorded_by, owner_id, created_at)
    SELECT gen_random_uuid(), o.id, p.id, o.paid_amount, o.paid_amount, o.paid_amount, p.purchase_date, p.attachment_url, COALESCE(o.paid_by, o.issued_by), o.owner_id, o.paid_at
    FROM purchase_orders o
      JOIN purchases p ON p.purchase_order_id = o.id AND p.total_amount > 0 AND p.deleted_at IS NULL
    WHERE o.paid_at IS NOT NULL AND p.attachment_url IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM purchase_payments x WHERE x.purchase_id = p.id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP TABLE IF EXISTS purchase_payments');
};
