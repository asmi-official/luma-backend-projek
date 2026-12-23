import type { Migration } from '../src/databases/migrator';

/** Mencari karyawan per cabang (daftar dan filter karyawan) tanpa membaca seluruh tabel. */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE INDEX IF NOT EXISTS karyawan_branches_company_idx
      ON karyawan_branches (company_id)
      WHERE deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP INDEX IF EXISTS karyawan_branches_company_idx;');
};
