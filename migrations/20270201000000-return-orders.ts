import type { Migration } from '../src/databases/migrator';

/**
 * Return: barang rusak yang dikembalikan customer, selalu dari satu DO yang sudah diterima. Diselesaikan dengan barang
 * pengganti (DO baru yang menunjuk ke return-nya) atau uang kembali. type disiapkan untuk return pembelian ke supplier.
 *
 * Uang kembali dibagi per produk, supaya laporan penjualan per produk ikut berkurang di tanggal selesainya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS return_orders (
      id                UUID PRIMARY KEY,
      return_no         VARCHAR(100) NOT NULL,
      type              VARCHAR(20) NOT NULL DEFAULT 'sales' CHECK (type IN ('sales')),
      status            VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
      resolution        VARCHAR(20) NOT NULL CHECK (resolution IN ('replacement', 'refund')),
      sales_order_id    UUID NOT NULL REFERENCES sales_orders (id) ON DELETE RESTRICT,
      delivery_order_id UUID NOT NULL REFERENCES delivery_orders (id) ON DELETE RESTRICT,
      reason            VARCHAR(200) NOT NULL,
      photo_url         TEXT NOT NULL,
      approved_by       VARCHAR(100) NOT NULL,
      refund_amount     NUMERIC(18, 2) CHECK (refund_amount > 0),
      refund_proof_url  TEXT,
      is_test           BOOLEAN NOT NULL DEFAULT false,
      issued_by         VARCHAR(255) NOT NULL,
      finished_at       TIMESTAMPTZ,
      finished_by       VARCHAR(255),
      cancelled_at      TIMESTAMPTZ,
      cancelled_by      VARCHAR(255),
      cancel_reason     VARCHAR(200),
      company_id        UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id          UUID NOT NULL,
      created_by        VARCHAR(255) NOT NULL,
      updated_by        VARCHAR(255) NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (status <> 'done' OR finished_at IS NOT NULL),
      CHECK (status <> 'done' OR resolution <> 'refund' OR (refund_amount IS NOT NULL AND refund_proof_url IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS return_orders_owner_no_unique ON return_orders (owner_id, return_no);
    CREATE INDEX IF NOT EXISTS return_orders_owner_created_idx ON return_orders (owner_id, created_at);
    CREATE INDEX IF NOT EXISTS return_orders_delivery_idx ON return_orders (delivery_order_id);
    CREATE INDEX IF NOT EXISTS return_orders_sales_order_idx ON return_orders (sales_order_id);
    CREATE INDEX IF NOT EXISTS return_orders_refund_idx ON return_orders (company_id, finished_at)
      WHERE status = 'done' AND resolution = 'refund' AND NOT is_test;

    CREATE TABLE IF NOT EXISTS return_order_items (
      id                  UUID PRIMARY KEY,
      return_order_id     UUID NOT NULL REFERENCES return_orders (id) ON DELETE CASCADE,
      sales_order_item_id UUID NOT NULL REFERENCES sales_order_items (id) ON DELETE RESTRICT,
      quantity            INTEGER NOT NULL CHECK (quantity > 0),
      refund_amount       NUMERIC(18, 2),
      owner_id            UUID NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS return_order_items_unique ON return_order_items (return_order_id, sales_order_item_id);

    ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS return_order_id UUID;
    ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_return_order_id_fkey;
    ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_return_order_id_fkey
      FOREIGN KEY (return_order_id) REFERENCES return_orders (id) ON DELETE RESTRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS delivery_orders_return_unique ON delivery_orders (return_order_id) WHERE status <> 'cancelled';

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Return', 'Barang yang dikembalikan customer: diganti atau uangnya kembali',
           parent.user_id, parent.id, 2, true, 'system', 'system', now(), now()
    FROM (
      SELECT id, user_id FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'TRANSAKSI' AND owner_id IS NULL AND deleted_at IS NULL
      ORDER BY created_at LIMIT 1
    ) parent
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Return' AND owner_id IS NULL AND deleted_at IS NULL
    );
  `);
};

// tanpa return_order_id, DO pengganti akan terbaca sebagai kiriman SO, jadi barisnya ikut dihapus
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (
      SELECT id FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Return' AND owner_id IS NULL
    );
    DELETE FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Return' AND owner_id IS NULL;
    ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_return_order_id_fkey;
    DROP TABLE IF EXISTS return_order_items;
    DROP TABLE IF EXISTS return_orders;
    DELETE FROM delivery_orders WHERE return_order_id IS NOT NULL;
    DROP INDEX IF EXISTS delivery_orders_return_unique;
    ALTER TABLE delivery_orders DROP COLUMN IF EXISTS return_order_id;
  `);
};
