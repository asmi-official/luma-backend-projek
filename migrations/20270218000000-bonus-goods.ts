import type { Migration } from '../src/databases/migrator';

/**
 * Barang gratis di Sales Order boleh bukan produk: bahan dari Inventory, atau barang yang stoknya tidak dicatat (mis. botol kosong dari supplier).
 * material_name terisi = bahan Inventory, disebut dengan namanya karena satu bahan bisa punya banyak stok masuk.
 * material_uses.sales_order_item_id terisi = bahan yang dikirim apa adanya sebagai bonus, bukan yang dipakai membuat produk.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS material_name VARCHAR(255), ALTER COLUMN product_id DROP NOT NULL;
    ALTER TABLE sales_order_items
      ADD CONSTRAINT sales_order_items_goods_check CHECK (product_id IS NOT NULL OR is_bonus),
      ADD CONSTRAINT sales_order_items_material_check CHECK (product_id IS NULL OR material_name IS NULL);
    ALTER TABLE transaction_items ALTER COLUMN product_id DROP NOT NULL;

    ALTER TABLE material_uses ADD COLUMN IF NOT EXISTS sales_order_item_id UUID REFERENCES sales_order_items (id) ON DELETE RESTRICT;
    ALTER TABLE material_uses ADD CONSTRAINT material_uses_bonus_check CHECK (sales_order_item_id IS NULL OR delivery_order_id IS NOT NULL);
    -- bahan yang sama bisa dipakai membuat produknya dan dikirim sebagai bonus di DO yang sama
    DROP INDEX IF EXISTS material_uses_delivery_unique;
    CREATE UNIQUE INDEX material_uses_delivery_unique ON material_uses (delivery_order_id, inventory_id, COALESCE(sales_order_item_id, delivery_order_id)) WHERE delivery_order_id IS NOT NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM material_uses WHERE sales_order_item_id IS NOT NULL;
    DROP INDEX IF EXISTS material_uses_delivery_unique;
    CREATE UNIQUE INDEX material_uses_delivery_unique ON material_uses (delivery_order_id, inventory_id) WHERE delivery_order_id IS NOT NULL;
    ALTER TABLE material_uses DROP COLUMN IF EXISTS sales_order_item_id;

    -- barang gratis yang bukan produk tidak bisa disimpan oleh versi sebelumnya
    DELETE FROM transaction_items WHERE product_id IS NULL;
    DELETE FROM return_order_items WHERE sales_order_item_id IN (SELECT id FROM sales_order_items WHERE product_id IS NULL);
    DELETE FROM delivery_order_items WHERE sales_order_item_id IN (SELECT id FROM sales_order_items WHERE product_id IS NULL);
    DELETE FROM sales_order_items WHERE product_id IS NULL;
    ALTER TABLE transaction_items ALTER COLUMN product_id SET NOT NULL;
    ALTER TABLE sales_order_items DROP CONSTRAINT IF EXISTS sales_order_items_goods_check, DROP CONSTRAINT IF EXISTS sales_order_items_material_check;
    ALTER TABLE sales_order_items DROP COLUMN IF EXISTS material_name, ALTER COLUMN product_id SET NOT NULL;
  `);
};
