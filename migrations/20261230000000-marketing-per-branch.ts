import type { Migration } from '../src/databases/migrator';

const TABLES = [
  'marketing_asset_folders',
  'marketing_assets',
  'marketing_briefs',
  'marketing_contents',
  'marketing_schedules',
  'marketing_publications',
  'marketing_social_accounts',
];

/**
 * Data Pemasaran jadi milik satu cabang lewat company_id, termasuk kategori konten buatan bisnis
 * (flex_params CONTENT_CATEGORIES). Data yang sudah ada masuk ke Pusat milik ownernya. Nama brief, nama
 * folder, dan akun sosial media sekarang unik per cabang, bukan per bisnis.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TEMP TABLE pusat_marketing ON COMMIT DROP AS
      SELECT DISTINCT ON (owner_id) owner_id, id
      FROM companies
      WHERE company_cabang = false AND deleted_at IS NULL
      ORDER BY owner_id, created_at;

    ${TABLES.map(
      (table) => `
    ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS company_id UUID;
    UPDATE ${table} SET company_id = pusat.id FROM pusat_marketing pusat
      WHERE ${table}.owner_id = pusat.owner_id AND ${table}.company_id IS NULL;`
    ).join('')}

    UPDATE flex_params SET company_id = pusat.id FROM pusat_marketing pusat
      WHERE flex_params.owner_id = pusat.owner_id AND flex_params.company_id IS NULL
        AND flex_params.type_param = 'CONTENT_CATEGORIES';

    DROP INDEX IF EXISTS mkt_brief_owner_name_unique;
    DROP INDEX IF EXISTS mkt_asset_folder_owner_name_unique;
    DROP INDEX IF EXISTS mkt_social_owner_external_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_brief_company_name_unique
      ON marketing_briefs (company_id, lower(brand_name)) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_asset_folder_company_name_unique
      ON marketing_asset_folders (company_id, lower(name)) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_social_company_external_unique
      ON marketing_social_accounts (company_id, platform_id, external_id)
      WHERE deleted_at IS NULL AND external_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS mkt_asset_company_folder_idx ON marketing_assets (company_id, folder_id, created_at);
    CREATE INDEX IF NOT EXISTS mkt_content_company_status_idx ON marketing_contents (company_id, status, created_at);
    CREATE INDEX IF NOT EXISTS mkt_schedule_company_idx ON marketing_schedules (company_id) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS mkt_publication_company_idx ON marketing_publications (company_id, scheduled_at);
    CREATE INDEX IF NOT EXISTS mkt_social_company_platform_idx ON marketing_social_accounts (company_id, platform_id);
  `);
};

// index unik per bisnis hanya bisa dipasang lagi bila belum ada nama / akun yang sama di dua cabang
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_brief_owner_name_unique
      ON marketing_briefs (owner_id, lower(brand_name)) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_asset_folder_owner_name_unique
      ON marketing_asset_folders (owner_id, lower(name)) WHERE deleted_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_social_owner_external_unique
      ON marketing_social_accounts (owner_id, platform_id, external_id)
      WHERE deleted_at IS NULL AND external_id IS NOT NULL;
    UPDATE flex_params SET company_id = NULL WHERE type_param = 'CONTENT_CATEGORIES';
    ${TABLES.map((table) => `ALTER TABLE ${table} DROP COLUMN IF EXISTS company_id;`).join('\n    ')}
  `);
};
