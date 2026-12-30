import type { Migration } from '../src/databases/migrator';

/**
 * Purchase Order ke supplier: terbit, barang datang (boleh bertahap, tiap kedatangan menambah stok Inventory), lalu
 * dibayar penuh sekali dan tercatat di purchases (menu Pengeluaran). Nama, harga, dan data supplier disalin saat terbit,
 * karena dokumen yang terbit tidak boleh ikut berubah.
 *
 * Return pembelian memakai return_orders yang sama dengan return penjualan, dibedakan oleh type.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id                    UUID PRIMARY KEY,
      po_no                 VARCHAR(100) NOT NULL,
      status                VARCHAR(20) NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'partial', 'received', 'cancelled')),
      supplier_id           UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      supplier_name         VARCHAR(255) NOT NULL,
      supplier_contact      VARCHAR(150) NOT NULL,
      supplier_phone        VARCHAR(50) NOT NULL,
      supplier_address      TEXT NOT NULL,
      bank_name             VARCHAR(100) NOT NULL,
      bank_account_no       VARCHAR(50) NOT NULL,
      bank_account_name     VARCHAR(150) NOT NULL,
      delivery_address      TEXT NOT NULL,
      needed_date           DATE NOT NULL,
      note                  VARCHAR(500),
      total                 NUMERIC(14, 2) NOT NULL CHECK (total > 0),
      issued_by             VARCHAR(255) NOT NULL,
      sent_at               TIMESTAMPTZ,
      paid_at               TIMESTAMPTZ,
      paid_by               VARCHAR(255),
      paid_amount           NUMERIC(14, 2) CHECK (paid_amount > 0),
      received_at           TIMESTAMPTZ,
      closed_at             TIMESTAMPTZ,
      closed_by             VARCHAR(255),
      close_reason          VARCHAR(200),
      cancelled_at          TIMESTAMPTZ,
      cancelled_by          VARCHAR(255),
      cancel_reason         VARCHAR(200),
      company_id            UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id              UUID NOT NULL,
      created_by            VARCHAR(255) NOT NULL,
      updated_by            VARCHAR(255) NOT NULL,
      created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((paid_at IS NULL) = (paid_amount IS NULL)),
      CHECK (status <> 'cancelled' OR cancel_reason IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_owner_no_unique ON purchase_orders (owner_id, po_no);
    CREATE INDEX IF NOT EXISTS purchase_orders_company_needed_idx ON purchase_orders (company_id, needed_date);
    CREATE INDEX IF NOT EXISTS purchase_orders_supplier_idx ON purchase_orders (supplier_id);

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id                UUID PRIMARY KEY,
      purchase_order_id UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
      name              VARCHAR(255) NOT NULL,
      unit_id           UUID NOT NULL,
      unit              VARCHAR(100) NOT NULL,
      quantity          NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
      price             NUMERIC(14, 2) NOT NULL CHECK (price > 0),
      products          JSONB NOT NULL DEFAULT '[]',
      owner_id          UUID NOT NULL
    );
    CREATE INDEX IF NOT EXISTS purchase_order_items_order_idx ON purchase_order_items (purchase_order_id);

    CREATE TABLE IF NOT EXISTS purchase_receipts (
      id                UUID PRIMARY KEY,
      purchase_order_id UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
      return_order_id   UUID REFERENCES return_orders (id) ON DELETE RESTRICT,
      photo_url         TEXT NOT NULL,
      received_by       VARCHAR(100) NOT NULL,
      recorded_by       VARCHAR(255) NOT NULL,
      owner_id          UUID NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS purchase_receipts_order_idx ON purchase_receipts (purchase_order_id);
    CREATE INDEX IF NOT EXISTS purchase_receipts_return_idx ON purchase_receipts (return_order_id);

    CREATE TABLE IF NOT EXISTS purchase_receipt_items (
      id                     UUID PRIMARY KEY,
      purchase_receipt_id    UUID NOT NULL REFERENCES purchase_receipts (id) ON DELETE CASCADE,
      purchase_order_item_id UUID NOT NULL REFERENCES purchase_order_items (id) ON DELETE CASCADE,
      quantity               NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
      inventory_id           UUID NOT NULL REFERENCES inventories (id) ON DELETE RESTRICT,
      owner_id               UUID NOT NULL
    );
    CREATE INDEX IF NOT EXISTS purchase_receipt_items_receipt_idx ON purchase_receipt_items (purchase_receipt_id);
    CREATE INDEX IF NOT EXISTS purchase_receipt_items_order_item_idx ON purchase_receipt_items (purchase_order_item_id);

    ALTER TABLE purchases ADD COLUMN IF NOT EXISTS purchase_order_id UUID;
    ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_purchase_order_id_fkey;
    ALTER TABLE purchases ADD CONSTRAINT purchases_purchase_order_id_fkey
      FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders (id) ON DELETE RESTRICT;
    CREATE INDEX IF NOT EXISTS purchases_purchase_order_idx ON purchases (purchase_order_id) WHERE purchase_order_id IS NOT NULL;

    ALTER TABLE return_orders ADD COLUMN IF NOT EXISTS purchase_order_id UUID;
    ALTER TABLE return_orders ALTER COLUMN sales_order_id DROP NOT NULL;
    ALTER TABLE return_orders ALTER COLUMN delivery_order_id DROP NOT NULL;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_type_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_purchase_order_id_fkey;
    ALTER TABLE return_orders
      ADD CONSTRAINT return_orders_type_check CHECK (type IN ('sales', 'purchase')),
      ADD CONSTRAINT return_orders_source_check CHECK (
        (type = 'sales' AND sales_order_id IS NOT NULL AND delivery_order_id IS NOT NULL AND purchase_order_id IS NULL)
        OR (type = 'purchase' AND purchase_order_id IS NOT NULL AND sales_order_id IS NULL AND delivery_order_id IS NULL)
      ),
      ADD CONSTRAINT return_orders_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders (id) ON DELETE RESTRICT;
    CREATE INDEX IF NOT EXISTS return_orders_purchase_order_idx ON return_orders (purchase_order_id) WHERE purchase_order_id IS NOT NULL;

    ALTER TABLE return_order_items ADD COLUMN IF NOT EXISTS purchase_order_item_id UUID;
    ALTER TABLE return_order_items ALTER COLUMN sales_order_item_id DROP NOT NULL;
    ALTER TABLE return_order_items ALTER COLUMN quantity TYPE NUMERIC(12, 2);
    ALTER TABLE return_order_items DROP CONSTRAINT IF EXISTS return_order_items_source_check;
    ALTER TABLE return_order_items DROP CONSTRAINT IF EXISTS return_order_items_purchase_order_item_id_fkey;
    ALTER TABLE return_order_items
      ADD CONSTRAINT return_order_items_source_check CHECK ((sales_order_item_id IS NULL) <> (purchase_order_item_id IS NULL)),
      ADD CONSTRAINT return_order_items_purchase_order_item_id_fkey
        FOREIGN KEY (purchase_order_item_id) REFERENCES purchase_order_items (id) ON DELETE RESTRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS return_order_items_purchase_unique ON return_order_items (return_order_id, purchase_order_item_id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS purchase_receipt_items;
    DROP TABLE IF EXISTS purchase_receipts;

    DELETE FROM return_orders WHERE type = 'purchase';
    ALTER TABLE return_order_items DROP CONSTRAINT IF EXISTS return_order_items_source_check;
    DROP INDEX IF EXISTS return_order_items_purchase_unique;
    ALTER TABLE return_order_items DROP COLUMN IF EXISTS purchase_order_item_id;
    ALTER TABLE return_order_items ALTER COLUMN quantity TYPE INTEGER;
    ALTER TABLE return_order_items ALTER COLUMN sales_order_item_id SET NOT NULL;

    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_source_check;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_type_check;
    ALTER TABLE return_orders ADD CONSTRAINT return_orders_type_check CHECK (type IN ('sales'));
    ALTER TABLE return_orders DROP COLUMN IF EXISTS purchase_order_id;
    ALTER TABLE return_orders ALTER COLUMN sales_order_id SET NOT NULL;
    ALTER TABLE return_orders ALTER COLUMN delivery_order_id SET NOT NULL;

    ALTER TABLE purchases DROP COLUMN IF EXISTS purchase_order_id;
    DROP TABLE IF EXISTS purchase_order_items;
    DROP TABLE IF EXISTS purchase_orders;
  `);
};
