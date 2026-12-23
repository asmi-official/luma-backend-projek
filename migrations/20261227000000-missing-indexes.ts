import type { Migration } from '../src/databases/migrator';

/**
 * Index untuk kolom yang selalu dipakai menyaring data (terutama owner_id) di tabel yang sebelumnya
 * hanya punya primary key. Tanpa ini PostgreSQL membaca seluruh tabel, data semua usaha, di setiap query.
 */
const INDEXES: [name: string, definition: string][] = [
  ['products_owner_created_idx', 'products (owner_id, created_at)'],
  ['promos_owner_status_idx', 'promos (owner_id, status)'],
  // worker status promo mencari di semua usaha, hanya yang belum selesai
  ['promos_unfinished_idx', "promos (end_date) WHERE status IN ('Aktif', 'Terjadwal') AND deleted_at IS NULL"],
  ['companies_owner_idx', 'companies (owner_id)'],
  ['companies_user_idx', 'companies (user_id)'],
  ['companies_code_idx', 'companies (company_code)'],
  ['flex_params_type_owner_idx', 'flex_params (type_param, owner_id)'],
  ['flex_params_header_idx', 'flex_params (header_id)'],
  ['naming_series_key_idx', 'naming_series (owner_id, type_naming_series, year)'],
  ['users_company_idx', 'users (company_id) WHERE company_id IS NOT NULL'],
  ['mkt_asset_folder_idx', 'marketing_assets (folder_id) WHERE deleted_at IS NULL'],
  ['mkt_publication_content_idx', 'marketing_publications (content_id) WHERE deleted_at IS NULL'],
  ['mkt_schedule_account_schedule_idx', 'marketing_schedule_accounts (schedule_id)'],
  ['mkt_schedule_reference_schedule_idx', 'marketing_schedule_references (schedule_id)'],
];

export const up: Migration = async ({ context }) => {
  for (const [name, definition] of INDEXES) {
    await context.sequelize.query(`CREATE INDEX IF NOT EXISTS ${name} ON ${definition};`);
  }
};

export const down: Migration = async ({ context }) => {
  for (const [name] of INDEXES) await context.sequelize.query(`DROP INDEX IF EXISTS ${name};`);
};
