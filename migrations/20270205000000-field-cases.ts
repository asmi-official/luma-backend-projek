import type { Migration } from '../src/databases/migrator';

/**
 * Kasus lapangan: barang DO diterima kurang, transfer SO kurang atau lebih, dan barang PO yang ditolak atau datang lebih.
 *
 * received_quantity kosong berarti sama dengan yang dikirim, jadi DO lama tidak perlu diubah. returned_quantity = yang
 * kembali ke gudang dalam keadaan baik. Kolom kuantitas penerimaan PO dipisah supaya `quantity` tetap berarti bagian
 * pesanan yang diterima, seperti yang sudah dipakai hitungan sisa dan return.
 *
 * sales_orders.is_test dan purchases.delivery_order_id diisi untuk data lama, supaya pembayaran tes dan ongkir DO lama
 * ikut dikenali.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS shortage_reason VARCHAR(200);
    ALTER TABLE delivery_order_items
      ADD COLUMN IF NOT EXISTS received_quantity INTEGER CHECK (received_quantity >= 0),
      ADD COLUMN IF NOT EXISTS returned_quantity INTEGER CHECK (returned_quantity >= 0);

    -- pengganti yang diterima kurang dikirim lagi, jadi yang dibatasi satu hanya yang masih berjalan
    DROP INDEX IF EXISTS delivery_orders_return_unique;
    CREATE UNIQUE INDEX delivery_orders_return_unique ON delivery_orders (return_order_id) WHERE status IN ('shipping', 'checking');

    CREATE TABLE IF NOT EXISTS sales_order_transfers (
      id             UUID PRIMARY KEY,
      sales_order_id UUID NOT NULL REFERENCES sales_orders (id) ON DELETE CASCADE,
      amount         NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      proof_url      TEXT NOT NULL,
      recorded_by    VARCHAR(255) NOT NULL,
      owner_id       UUID NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS sales_order_transfers_order_idx ON sales_order_transfers (sales_order_id);

    ALTER TABLE sales_orders
      ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS refund_due NUMERIC(18, 2) CHECK (refund_due > 0),
      ADD COLUMN IF NOT EXISTS refund_proof_url TEXT,
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refunded_by VARCHAR(255);
    UPDATE sales_orders o SET is_test = true
    WHERE EXISTS (SELECT 1 FROM transactions t WHERE t.sales_order_id = o.id AND t.status IN ('paid', 'refunded') AND t.is_test)
      AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.sales_order_id = o.id AND t.status IN ('paid', 'refunded') AND NOT t.is_test);

    ALTER TABLE purchase_receipts ADD COLUMN IF NOT EXISTS reject_photo_url TEXT;
    ALTER TABLE purchase_receipt_items
      ADD COLUMN IF NOT EXISTS rejected_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
      ADD COLUMN IF NOT EXISTS reject_reason VARCHAR(200),
      ADD COLUMN IF NOT EXISTS bonus_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (bonus_quantity >= 0),
      ADD COLUMN IF NOT EXISTS excess_quantity NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (excess_quantity >= 0),
      ALTER COLUMN inventory_id DROP NOT NULL;
    ALTER TABLE purchase_receipt_items DROP CONSTRAINT IF EXISTS purchase_receipt_items_quantity_check;
    ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_quantity_check CHECK (quantity >= 0);

    CREATE INDEX IF NOT EXISTS purchase_receipt_items_inventory_idx ON purchase_receipt_items (inventory_id);

    ALTER TABLE purchases ADD COLUMN IF NOT EXISTS delivery_order_id UUID;
    ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_delivery_order_id_fkey;
    ALTER TABLE purchases ADD CONSTRAINT purchases_delivery_order_id_fkey
      FOREIGN KEY (delivery_order_id) REFERENCES delivery_orders (id) ON DELETE RESTRICT;
    UPDATE purchases p SET delivery_order_id = d.id FROM delivery_orders d
    WHERE d.owner_id = p.owner_id AND d.company_id = p.company_id AND d.status = 'received' AND d.shipping_paid_by = 'company'
      AND p.note = 'Ongkir ' || d.do_no AND p.deleted_at IS NULL;

    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS stock_correction_reason VARCHAR(200),
      ADD COLUMN IF NOT EXISTS stock_corrected_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS stock_corrected_by VARCHAR(255);

    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS refund_restocked BOOLEAN;
  `);
};

// delivery_orders_return_unique tetap yang baru: yang lama gagal dibuat kalau satu return sudah punya dua DO pengganti
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE transactions DROP COLUMN IF EXISTS refund_restocked;
    ALTER TABLE products
      DROP COLUMN IF EXISTS stock_correction_reason, DROP COLUMN IF EXISTS stock_corrected_at, DROP COLUMN IF EXISTS stock_corrected_by;
    ALTER TABLE purchases DROP COLUMN IF EXISTS delivery_order_id;

    DROP INDEX IF EXISTS purchase_receipt_items_inventory_idx;
    DELETE FROM purchase_receipt_items WHERE inventory_id IS NULL OR quantity = 0;
    ALTER TABLE purchase_receipt_items DROP CONSTRAINT IF EXISTS purchase_receipt_items_quantity_check;
    ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_quantity_check CHECK (quantity > 0);
    ALTER TABLE purchase_receipt_items
      ALTER COLUMN inventory_id SET NOT NULL,
      DROP COLUMN IF EXISTS rejected_quantity, DROP COLUMN IF EXISTS reject_reason,
      DROP COLUMN IF EXISTS bonus_quantity, DROP COLUMN IF EXISTS excess_quantity;
    ALTER TABLE purchase_receipts DROP COLUMN IF EXISTS reject_photo_url;

    ALTER TABLE sales_orders
      DROP COLUMN IF EXISTS is_test, DROP COLUMN IF EXISTS refund_due, DROP COLUMN IF EXISTS refund_proof_url,
      DROP COLUMN IF EXISTS refunded_at, DROP COLUMN IF EXISTS refunded_by;
    DROP TABLE IF EXISTS sales_order_transfers;

    ALTER TABLE delivery_order_items DROP COLUMN IF EXISTS received_quantity, DROP COLUMN IF EXISTS returned_quantity;
    ALTER TABLE delivery_orders DROP COLUMN IF EXISTS shortage_reason;
  `);
};
