import type { Migration } from '../src/databases/migrator';

/**
 * Satuan besar, misalnya 1 karton isi 24 botol. Semua jumlah tetap disimpan dalam satuan kecil (stok, SO, DO, PO, Return),
 * jadi pack_unit dan pack_size hanya menjelaskan cara barangnya dibeli atau dijual. Di baris SO dan PO keduanya disalin
 * saat terbit, jadi isi karton yang diganti kemudian tidak mengubah dokumennya.
 *
 * products.pack_price = harga partai per satuan besar. bulk_price kosong dengan pack_price terisi berarti dijual per
 * satuan besar saja.
 *
 * Satu SO boleh memuat satu produk dua kali: baris satuan besar dan baris satuan lepasnya, karena harganya berbeda.
 *
 * Harga di baris SO, PO, dan penjualan tetap per satuan kecil, tetapi tidak lagi dibatasi 2 desimal: harga karton dibagi
 * isinya sering tidak bulat, dan dikali jumlahnya harus kembali pas.
 */
const TABLES = ['products', 'sales_order_items'];
const PURCHASE_TABLES = ['purchase_order_items', 'inventories'];

const addPack = (table: string, size: string): string => `
  ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS pack_unit VARCHAR(50), ADD COLUMN IF NOT EXISTS pack_size ${size};
  ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_pack_check;
  ALTER TABLE ${table} ADD CONSTRAINT ${table}_pack_check CHECK ((pack_unit IS NULL) = (pack_size IS NULL) AND (pack_size IS NULL OR pack_size > 1));`;

export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ${TABLES.map((table) => addPack(table, 'INTEGER')).join('')}
    ${PURCHASE_TABLES.map((table) => addPack(table, 'NUMERIC(12, 2)')).join('')}

    ALTER TABLE products ADD COLUMN IF NOT EXISTS pack_price NUMERIC(14, 2);
    ALTER TABLE products DROP CONSTRAINT IF EXISTS products_pack_price_check;
    ALTER TABLE products ADD CONSTRAINT products_pack_price_check CHECK (pack_price IS NULL OR (pack_price > 0 AND pack_size IS NOT NULL));

    DROP INDEX IF EXISTS sales_order_items_order_product_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS sales_order_items_order_product_unit_unique ON sales_order_items (sales_order_id, product_id, (pack_unit IS NULL));

    ALTER TABLE sales_order_items ALTER COLUMN price TYPE NUMERIC;
    ALTER TABLE purchase_order_items ALTER COLUMN price TYPE NUMERIC;
    ALTER TABLE transaction_items ALTER COLUMN price TYPE NUMERIC, ALTER COLUMN normal_price TYPE NUMERIC;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS sales_order_items_order_product_unit_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS sales_order_items_order_product_unique ON sales_order_items (sales_order_id, product_id);
    ALTER TABLE transaction_items ALTER COLUMN price TYPE NUMERIC(12, 2), ALTER COLUMN normal_price TYPE NUMERIC(12, 2);
    ALTER TABLE purchase_order_items ALTER COLUMN price TYPE NUMERIC(14, 2);
    ALTER TABLE sales_order_items ALTER COLUMN price TYPE NUMERIC(12, 2);
    ALTER TABLE products DROP COLUMN IF EXISTS pack_price;
    ${[...TABLES, ...PURCHASE_TABLES].map((table) => `ALTER TABLE ${table} DROP COLUMN IF EXISTS pack_unit, DROP COLUMN IF EXISTS pack_size;`).join('\n')}
  `);
};
