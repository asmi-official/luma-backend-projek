import type { Migration } from '../src/databases/migrator';

// penanda baris yang dihapus migration ini, supaya down hanya mengembalikan baris itu
const DELETED_BY = 'migration-remove-report-menu';

/**
 * Menu Laporan dihapus: halamannya tidak pernah dibuat dan isinya akan sama dengan Dashboard.
 * Aksesnya di role ikut dihapus, karena role yang masih menunjuk ke menu ini tidak bisa disimpan ulang.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(
    `
    WITH menu AS (
      UPDATE flex_params SET deleted_at = now(), deleted_by = :deletedBy
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Laporan' AND deleted_at IS NULL
      RETURNING id
    )
    UPDATE role_menu_permissions SET deleted_at = now(), deleted_by = :deletedBy
    WHERE flex_param_menu_id IN (SELECT id FROM menu) AND deleted_at IS NULL;
  `,
    { replacements: { deletedBy: DELETED_BY } },
  );
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(
    `
    UPDATE flex_params SET deleted_at = NULL, deleted_by = NULL WHERE deleted_by = :deletedBy;
    UPDATE role_menu_permissions SET deleted_at = NULL, deleted_by = NULL WHERE deleted_by = :deletedBy;
  `,
    { replacements: { deletedBy: DELETED_BY } },
  );
};
