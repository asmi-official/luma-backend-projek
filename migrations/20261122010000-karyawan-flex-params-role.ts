import type { Migration } from '../src/databases/migrator';

/**
 * karyawans.flex_params_role_id — relasi role karyawan ke master role
 * di flex_params (type_param = ROLE_OWNER).
 *
 * Nullable: data lama hanya menyimpan nama role sebagai string di kolom `role`,
 * jadi tidak bisa langsung dipetakan ke id tanpa menebak.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE karyawans ADD COLUMN IF NOT EXISTS flex_params_role_id UUID;

    CREATE INDEX IF NOT EXISTS karyawans_flex_params_role_id_idx
      ON karyawans (flex_params_role_id);

    DO $$
    BEGIN
      ALTER TABLE karyawans
        ADD CONSTRAINT karyawans_flex_params_role_id_fkey
        FOREIGN KEY (flex_params_role_id) REFERENCES flex_params (id)
        ON UPDATE CASCADE ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE karyawans DROP CONSTRAINT IF EXISTS karyawans_flex_params_role_id_fkey;
    DROP INDEX IF EXISTS karyawans_flex_params_role_id_idx;
    ALTER TABLE karyawans DROP COLUMN IF EXISTS flex_params_role_id;
  `);
};
