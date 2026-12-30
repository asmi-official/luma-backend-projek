import type { Migration } from '../src/databases/migrator';

/**
 * Sales Order (SO): pesanan partai dari toko online. Satu SO untuk satu cabang, karena stok dan pengirimannya milik
 * cabang itu. Terpisah dari transactions karena SO dikonfirmasi dulu, belum dibayar, dan nanti bisa dikirim bertahap.
 * Pembelinya user biasa (buyer_id), jadi satu akun bisa memesan ke banyak usaha.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS sales_orders (
      id             UUID PRIMARY KEY,
      so_no          VARCHAR(100) NOT NULL,
      status         VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'confirmed', 'rejected')),
      buyer_id       UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
      buyer_name     VARCHAR(150) NOT NULL,
      contact_name   VARCHAR(100) NOT NULL,
      contact_phone  VARCHAR(20) NOT NULL,
      address        VARCHAR(500) NOT NULL,
      customer_po_no VARCHAR(100),
      note           VARCHAR(500),
      total          NUMERIC(18,2) NOT NULL CHECK (total > 0),
      confirmed_at   TIMESTAMPTZ,
      rejected_at    TIMESTAMPTZ,
      reject_reason  VARCHAR(200),
      company_id     UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id       UUID NOT NULL,
      created_by     VARCHAR(255) NOT NULL,
      updated_by     VARCHAR(255) NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_owner_no_unique ON sales_orders (owner_id, so_no);
    CREATE INDEX IF NOT EXISTS sales_orders_owner_status_idx ON sales_orders (owner_id, status, created_at);
    CREATE INDEX IF NOT EXISTS sales_orders_buyer_idx ON sales_orders (buyer_id, created_at);

    CREATE TABLE IF NOT EXISTS sales_order_items (
      id             UUID PRIMARY KEY,
      sales_order_id UUID NOT NULL REFERENCES sales_orders (id) ON DELETE CASCADE,
      product_id     UUID NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
      product_name   VARCHAR(255) NOT NULL,
      unit           VARCHAR(100) NOT NULL,
      quantity       INTEGER NOT NULL CHECK (quantity > 0),
      price          NUMERIC(12,2) NOT NULL,
      lead_time_days INTEGER,
      owner_id       UUID NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS sales_order_items_order_product_unique ON sales_order_items (sales_order_id, product_id);
    CREATE INDEX IF NOT EXISTS sales_order_items_product_idx ON sales_order_items (product_id);

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Sales Order', 'Pesanan partai dari toko online: terima atau tolak',
           parent.user_id, parent.id, 2, true, 'system', 'system', now(), now()
    FROM (
      SELECT id, user_id FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'TRANSAKSI' AND owner_id IS NULL AND deleted_at IS NULL
      ORDER BY created_at LIMIT 1
    ) parent
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Sales Order' AND owner_id IS NULL AND deleted_at IS NULL
    );
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (
      SELECT id FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Sales Order' AND owner_id IS NULL
    );
    DELETE FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Sales Order' AND owner_id IS NULL;
    DROP TABLE IF EXISTS sales_order_items;
    DROP TABLE IF EXISTS sales_orders;
  `);
};
