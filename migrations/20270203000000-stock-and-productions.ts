import type { Migration } from '../src/databases/migrator';

const SHARED_MENU = `type_param = 'MENU_APP_LUMA' AND owner_id IS NULL AND deleted_at IS NULL`;

/**
 * DO memotong stok produk, Produksi mengolah bahan Inventory menjadi stok produk, dan produk yang dibuat saat dipesan
 * (made_to_order) memotong bahannya langsung saat terjual. made_to_order disalin ke transaksi dan DO, supaya pembatalannya
 * tetap benar walau pilihan di produknya sudah diganti.
 *
 * delivery_order_items.stock_before kosong untuk DO yang terbit sebelum ini: stoknya tidak pernah dipotong, jadi tidak
 * dikembalikan juga kalau dibatalkan. material_uses mencatat stok masuk mana yang dipakai, supaya yang dibatalkan
 * mengembalikan bahannya ke tempat semula.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE products ADD COLUMN IF NOT EXISTS made_to_order BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS made_to_order BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE delivery_order_items
      ADD COLUMN IF NOT EXISTS stock_before INTEGER,
      ADD COLUMN IF NOT EXISTS made_to_order BOOLEAN NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS productions (
      id              UUID PRIMARY KEY,
      production_no   VARCHAR(100) NOT NULL,
      status          VARCHAR(20) NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'cancelled')),
      product_id      UUID NOT NULL REFERENCES products (id) ON DELETE RESTRICT,
      product_name    VARCHAR(255) NOT NULL,
      unit            VARCHAR(100) NOT NULL,
      quantity        INTEGER NOT NULL CHECK (quantity > 0),
      result_quantity INTEGER CHECK (result_quantity BETWEEN 0 AND quantity),
      failure_note    VARCHAR(200),
      worker_name     VARCHAR(100) NOT NULL,
      started_by      VARCHAR(255) NOT NULL,
      finished_at     TIMESTAMPTZ,
      finished_by     VARCHAR(255),
      cancelled_at    TIMESTAMPTZ,
      cancelled_by    VARCHAR(255),
      cancel_reason   VARCHAR(200),
      company_id      UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id        UUID NOT NULL,
      created_by      VARCHAR(255) NOT NULL,
      updated_by      VARCHAR(255) NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (status <> 'done' OR (finished_at IS NOT NULL AND result_quantity IS NOT NULL)),
      CHECK (result_quantity IS NULL OR result_quantity = quantity OR failure_note IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS productions_owner_no_unique ON productions (owner_id, production_no);
    CREATE INDEX IF NOT EXISTS productions_owner_created_idx ON productions (owner_id, created_at);
    CREATE INDEX IF NOT EXISTS productions_company_created_idx ON productions (company_id, created_at);
    CREATE INDEX IF NOT EXISTS productions_product_idx ON productions (product_id);

    CREATE TABLE IF NOT EXISTS material_uses (
      id                UUID PRIMARY KEY,
      inventory_id      UUID NOT NULL REFERENCES inventories (id) ON DELETE RESTRICT,
      name              VARCHAR(255) NOT NULL,
      unit              VARCHAR(100) NOT NULL,
      quantity          NUMERIC(18, 6) NOT NULL CHECK (quantity > 0),
      production_id     UUID REFERENCES productions (id) ON DELETE CASCADE,
      transaction_id    UUID REFERENCES transactions (id) ON DELETE CASCADE,
      delivery_order_id UUID REFERENCES delivery_orders (id) ON DELETE CASCADE,
      returned_at       TIMESTAMPTZ,
      owner_id          UUID NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (num_nonnulls(production_id, transaction_id, delivery_order_id) = 1)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS material_uses_production_unique ON material_uses (production_id, inventory_id) WHERE production_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS material_uses_transaction_unique ON material_uses (transaction_id, inventory_id) WHERE transaction_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS material_uses_delivery_unique ON material_uses (delivery_order_id, inventory_id) WHERE delivery_order_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS material_uses_inventory_idx ON material_uses (inventory_id);
    CREATE INDEX IF NOT EXISTS material_uses_owner_created_idx ON material_uses (owner_id, created_at);

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Produksi', 'Olah bahan dari Inventory menjadi stok produk',
           parent.user_id, parent.id, 2, true, 'system', 'system', now(), now()
    FROM (SELECT id, user_id FROM flex_params WHERE ${SHARED_MENU} AND value_param = 'SUPPLY CHAIN' ORDER BY created_at LIMIT 1) parent
    WHERE NOT EXISTS (SELECT 1 FROM flex_params WHERE ${SHARED_MENU} AND value_param = 'Produksi');
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (SELECT id FROM flex_params WHERE ${SHARED_MENU} AND value_param = 'Produksi');
    DELETE FROM flex_params WHERE ${SHARED_MENU} AND value_param = 'Produksi';
    DROP TABLE IF EXISTS material_uses;
    DROP TABLE IF EXISTS productions;
    ALTER TABLE delivery_order_items DROP COLUMN IF EXISTS stock_before, DROP COLUMN IF EXISTS made_to_order;
    ALTER TABLE transaction_items DROP COLUMN IF EXISTS made_to_order;
    ALTER TABLE products DROP COLUMN IF EXISTS made_to_order;
  `);
};
