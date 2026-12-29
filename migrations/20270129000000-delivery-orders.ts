import type { Migration } from '../src/databases/migrator';

/**
 * Delivery Order (DO): surat jalan untuk satu pengiriman dari satu Sales Order. Satu SO bisa dikirim bertahap, jadi
 * jumlahnya dicatat per produk SO. DO selesai setelah foto surat jalan yang ditandatangani penerima diunggah.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS delivery_orders (
      id             UUID PRIMARY KEY,
      do_no          VARCHAR(100) NOT NULL,
      status         VARCHAR(20) NOT NULL DEFAULT 'shipping' CHECK (status IN ('shipping', 'received', 'cancelled')),
      sales_order_id UUID NOT NULL REFERENCES sales_orders (id) ON DELETE RESTRICT,
      recipient_name VARCHAR(100) NOT NULL,
      sender_name    VARCHAR(100),
      address        VARCHAR(500) NOT NULL,
      receipt_url    TEXT,
      received_at    TIMESTAMPTZ,
      cancelled_at   TIMESTAMPTZ,
      company_id     UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id       UUID NOT NULL,
      created_by     VARCHAR(255) NOT NULL,
      updated_by     VARCHAR(255) NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (status <> 'received' OR receipt_url IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS delivery_orders_owner_no_unique ON delivery_orders (owner_id, do_no);
    CREATE INDEX IF NOT EXISTS delivery_orders_sales_order_idx ON delivery_orders (sales_order_id, created_at);

    CREATE TABLE IF NOT EXISTS delivery_order_items (
      id                  UUID PRIMARY KEY,
      delivery_order_id   UUID NOT NULL REFERENCES delivery_orders (id) ON DELETE CASCADE,
      sales_order_item_id UUID NOT NULL REFERENCES sales_order_items (id) ON DELETE RESTRICT,
      quantity            INTEGER NOT NULL CHECK (quantity > 0),
      owner_id            UUID NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS delivery_order_items_unique ON delivery_order_items (delivery_order_id, sales_order_item_id);
    CREATE INDEX IF NOT EXISTS delivery_order_items_sales_item_idx ON delivery_order_items (sales_order_item_id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS delivery_order_items;
    DROP TABLE IF EXISTS delivery_orders;
  `);
};
