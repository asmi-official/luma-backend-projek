import type { Migration } from '../src/databases/migrator';

/**
 * Harga modal (HPP) dari harga bahan dan takarannya. inventories.unit_cost = harga beli per 1 satuan stoknya; null = belum
 * diisi. products.auto_cost null = belum pernah dipilih, jadi harga modalnya masih yang diketik dan ditawarkan untuk
 * dihitung otomatis.
 *
 * material_uses, productions, dan delivery_order_items menyimpan harga saat itu, karena harga bahan bisa dikoreksi
 * sesudahnya. stock_before dan cost_before di productions menjelaskan rata-rata yang dihasilkan.
 *
 * Harga stok masuk lama yang berasal dari PO diisi dari harga PO-nya; barang bonus ikut membagi harganya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(20, 6) CHECK (unit_cost >= 0);
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS auto_cost BOOLEAN,
      ADD COLUMN IF NOT EXISTS extra_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (extra_cost >= 0);
    ALTER TABLE material_uses ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(20, 6);
    ALTER TABLE productions
      ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14, 2),
      ADD COLUMN IF NOT EXISTS stock_before INTEGER,
      ADD COLUMN IF NOT EXISTS cost_before NUMERIC(14, 2);
    ALTER TABLE delivery_order_items ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14, 2);

    UPDATE inventories i SET unit_cost = round(poi.price * ri.quantity / (ri.quantity + ri.bonus_quantity), 6)
    FROM purchase_receipt_items ri JOIN purchase_order_items poi ON poi.id = ri.purchase_order_item_id
    WHERE ri.inventory_id = i.id AND i.unit_cost IS NULL AND ri.quantity + ri.bonus_quantity > 0;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE delivery_order_items DROP COLUMN IF EXISTS unit_cost;
    ALTER TABLE productions DROP COLUMN IF EXISTS unit_cost, DROP COLUMN IF EXISTS stock_before, DROP COLUMN IF EXISTS cost_before;
    ALTER TABLE material_uses DROP COLUMN IF EXISTS unit_cost;
    ALTER TABLE products DROP COLUMN IF EXISTS auto_cost, DROP COLUMN IF EXISTS extra_cost;
    ALTER TABLE inventories DROP COLUMN IF EXISTS unit_cost;
  `);
};
