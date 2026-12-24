import type { Migration } from '../src/databases/migrator';

/**
 * products.source_product_id: produk paling awal dari sebuah hasil salin ke cabang lain, kosong untuk produk yang
 * dibuat sendiri. Index uniknya menjaga satu cabang tidak menerima salinan yang sama dua kali.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS source_product_id UUID REFERENCES products (id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS products_company_source_unique ON products (company_id, source_product_id)
      WHERE source_product_id IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS products_source_idx ON products (source_product_id)
      WHERE source_product_id IS NOT NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`ALTER TABLE products DROP COLUMN IF EXISTS source_product_id;`);
};
