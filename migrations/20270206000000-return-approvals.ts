import type { Migration } from '../src/databases/migrator';

/**
 * Return baru resmi sesudah customer atau supplier menyetujuinya: proposed (menunggu) dan revising (minta diubah) mendahului
 * open. history mencatat setiap usulan jumlah dan permintaan ubahnya. check_code untuk QR, sengaja berbeda dari id yang
 * membuka halaman persetujuannya.
 *
 * kind unfulfilled = barang SO lunas yang tidak bisa dikirim, jadi tanpa DO dan tanpa foto, dan selalu uang kembali. Kalau
 * semua barangnya dikembalikan, transaksinya batal dan return_order_id-nya menunjuk ke return itu. Penjualannya tetap
 * dihitung di tanggal lunas dan dikurangi di tanggal uangnya kembali, supaya laporan yang sudah lewat tidak berubah.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE return_orders
      ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'damaged' CHECK (kind IN ('damaged', 'unfulfilled')),
      ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS approval_proof_url TEXT,
      ADD COLUMN IF NOT EXISTS approval_recorded_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS refund_account VARCHAR(150),
      ADD COLUMN IF NOT EXISTS document_sent_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS check_code UUID NOT NULL DEFAULT gen_random_uuid();
    ALTER TABLE return_orders ALTER COLUMN photo_url DROP NOT NULL;
    ALTER TABLE return_orders ALTER COLUMN approved_by DROP NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS return_orders_check_code_unique ON return_orders (check_code);

    -- yang sudah ada disepakati lebih dulu di luar Luma, jadi langsung resmi sejak terbit
    UPDATE return_orders SET approved_at = created_at WHERE approved_at IS NULL;
    UPDATE return_orders r SET refund_amount = v.amount
    FROM (
      SELECT i.return_order_id, ROUND(SUM(i.quantity * COALESCE(s.price, p.price))) AS amount
      FROM return_order_items i
        LEFT JOIN sales_order_items s ON s.id = i.sales_order_item_id
        LEFT JOIN purchase_order_items p ON p.id = i.purchase_order_item_id
      GROUP BY 1
    ) v
    WHERE v.return_order_id = r.id AND r.status = 'open' AND r.resolution = 'refund' AND r.refund_amount IS NULL AND v.amount > 0;

    ALTER TABLE return_orders ALTER COLUMN status SET DEFAULT 'proposed';
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_status_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_kind_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_approval_check;
    ALTER TABLE return_orders
      ADD CONSTRAINT return_orders_status_check CHECK (status IN ('proposed', 'revising', 'open', 'done', 'cancelled')),
      ADD CONSTRAINT return_orders_source_check CHECK (
        (type = 'sales' AND sales_order_id IS NOT NULL AND purchase_order_id IS NULL)
        OR (type = 'purchase' AND purchase_order_id IS NOT NULL AND sales_order_id IS NULL AND delivery_order_id IS NULL)
      ),
      ADD CONSTRAINT return_orders_kind_source_check CHECK (
        (kind = 'damaged' AND photo_url IS NOT NULL AND (type = 'purchase' OR delivery_order_id IS NOT NULL))
        OR (kind = 'unfulfilled' AND type = 'sales' AND delivery_order_id IS NULL AND resolution = 'refund')
      ),
      ADD CONSTRAINT return_orders_approval_check CHECK (status NOT IN ('open', 'done') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));

    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS return_order_id UUID;
    ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_return_order_id_fkey;
    ALTER TABLE transactions ADD CONSTRAINT transactions_return_order_id_fkey FOREIGN KEY (return_order_id) REFERENCES return_orders (id) ON DELETE RESTRICT;
  `);
};

// skema lama tidak mengenal usulan dan return tanpa DO, jadi barisnya ikut dihapus
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE transactions DROP COLUMN IF EXISTS return_order_id;
    DELETE FROM return_orders WHERE kind = 'unfulfilled' OR approved_by IS NULL;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_approval_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_kind_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_status_check;
    ALTER TABLE return_orders ALTER COLUMN status SET DEFAULT 'open';
    ALTER TABLE return_orders
      ADD CONSTRAINT return_orders_status_check CHECK (status IN ('open', 'done', 'cancelled')),
      ADD CONSTRAINT return_orders_source_check CHECK (
        (type = 'sales' AND sales_order_id IS NOT NULL AND delivery_order_id IS NOT NULL AND purchase_order_id IS NULL)
        OR (type = 'purchase' AND purchase_order_id IS NOT NULL AND sales_order_id IS NULL AND delivery_order_id IS NULL)
      );
    ALTER TABLE return_orders ALTER COLUMN photo_url SET NOT NULL;
    ALTER TABLE return_orders ALTER COLUMN approved_by SET NOT NULL;
    ALTER TABLE return_orders
      DROP COLUMN IF EXISTS kind, DROP COLUMN IF EXISTS history, DROP COLUMN IF EXISTS approved_at, DROP COLUMN IF EXISTS approval_proof_url,
      DROP COLUMN IF EXISTS approval_recorded_by, DROP COLUMN IF EXISTS refund_account, DROP COLUMN IF EXISTS document_sent_at, DROP COLUMN IF EXISTS check_code;
  `);
};
