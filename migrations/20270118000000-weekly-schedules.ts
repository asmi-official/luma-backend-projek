import type { Migration } from '../src/databases/migrator';

/**
 * Jadwal tayang yang menyiapkan konten seminggu sekaligus:
 * - category_ids: kategori yang bergantian tiap hari tayang; kosong = selalu category_id
 * - prepare_weekly: konten Senin sampai Minggu dibuat hari Sabtu sebelumnya
 * - with_story: setiap postingan disusul Story dengan topik yang sama
 * - facebook_single_image: jadwal slide memakai satu gambar di Facebook
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_schedules
      ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS prepare_weekly BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS with_story BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS facebook_single_image BOOLEAN NOT NULL DEFAULT false;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_schedules
      DROP COLUMN IF EXISTS category_ids,
      DROP COLUMN IF EXISTS prepare_weekly,
      DROP COLUMN IF EXISTS with_story,
      DROP COLUMN IF EXISTS facebook_single_image;
  `);
};
