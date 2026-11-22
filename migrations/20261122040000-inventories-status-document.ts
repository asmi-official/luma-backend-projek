import type { Migration } from '../src/databases/migrator';

/**
 * inventories.status_document — Draft | Selesai.
 * Dokumen berstatus Selesai tidak bisa diubah lagi (dijaga di service).
 *
 * Ditambah nullable dulu, diisi 'Draft' untuk baris lama, baru dijadikan NOT NULL.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS status_document VARCHAR(20);

    UPDATE inventories SET status_document = 'Draft' WHERE status_document IS NULL;

    DO $$
    BEGIN
      ALTER TABLE inventories ALTER COLUMN status_document SET NOT NULL;
      ALTER TABLE inventories ALTER COLUMN status_document SET DEFAULT 'Draft';
    EXCEPTION WHEN others THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE inventories DROP COLUMN IF EXISTS status_document;
  `);
};
