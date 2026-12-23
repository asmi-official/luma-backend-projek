import type { Migration } from '../src/databases/migrator';

/**
 * Produk, promo, dan kategori produk (flex_params CATEGORY_OWNER) jadi milik satu cabang lewat company_id.
 * Data yang sudah ada masuk ke Pusat milik ownernya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE products ADD COLUMN IF NOT EXISTS company_id UUID;
    ALTER TABLE promos ADD COLUMN IF NOT EXISTS company_id UUID;
    ALTER TABLE flex_params ADD COLUMN IF NOT EXISTS company_id UUID;

    CREATE TEMP TABLE pusat ON COMMIT DROP AS
      SELECT DISTINCT ON (owner_id) owner_id, id
      FROM companies
      WHERE company_cabang = false AND deleted_at IS NULL
      ORDER BY owner_id, created_at;

    UPDATE products SET company_id = pusat.id FROM pusat
      WHERE products.owner_id = pusat.owner_id AND products.company_id IS NULL;
    UPDATE promos SET company_id = pusat.id FROM pusat
      WHERE promos.owner_id = pusat.owner_id AND promos.company_id IS NULL;
    UPDATE flex_params SET company_id = pusat.id FROM pusat
      WHERE flex_params.owner_id = pusat.owner_id AND flex_params.company_id IS NULL
        AND flex_params.type_param = 'CATEGORY_OWNER';

    CREATE INDEX IF NOT EXISTS products_company_created_idx ON products (company_id, created_at);
    CREATE INDEX IF NOT EXISTS promos_company_status_idx ON promos (company_id, status);
    CREATE INDEX IF NOT EXISTS flex_params_company_type_idx ON flex_params (company_id, type_param)
      WHERE company_id IS NOT NULL;
  `);
};

// products.company_id sudah ada sebelum migration ini, jadi kolomnya dibiarkan
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS products_company_created_idx;
    DROP INDEX IF EXISTS promos_company_status_idx;
    DROP INDEX IF EXISTS flex_params_company_type_idx;
    ALTER TABLE promos DROP COLUMN IF EXISTS company_id;
    ALTER TABLE flex_params DROP COLUMN IF EXISTS company_id;
  `);
};
