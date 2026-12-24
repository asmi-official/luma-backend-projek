import type { Migration } from '../src/databases/migrator';

/**
 * flex_params.source_param_id: kategori paling awal dari sebuah hasil salin ke cabang lain, sama seperti
 * products.source_product_id. Kosong untuk kategori yang dibuat sendiri dan untuk jenis master lain.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE flex_params
      ADD COLUMN IF NOT EXISTS source_param_id UUID REFERENCES flex_params (id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS flex_params_company_source_unique ON flex_params (company_id, source_param_id)
      WHERE source_param_id IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS flex_params_source_idx ON flex_params (source_param_id)
      WHERE source_param_id IS NOT NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`ALTER TABLE flex_params DROP COLUMN IF EXISTS source_param_id;`);
};
