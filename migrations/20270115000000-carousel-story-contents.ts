import type { Migration } from '../src/databases/migrator';

/**
 * Konten slide (media_type 'carousel') dan Story (media_type 'story'), dibuat AI atau diunggah sendiri:
 *   marketing_contents  : + slide_count dan slides (gambar tiap slide, urut). Konten yang diunggah sendiri tidak punya
 *                         brief dan kategori, jadi kolomnya boleh kosong
 *   marketing_schedules : + slide_count untuk konten slide jadwal
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS slide_count INTEGER,
      ADD COLUMN IF NOT EXISTS slides JSONB NOT NULL DEFAULT '[]',
      ALTER COLUMN brief_id DROP NOT NULL,
      ALTER COLUMN brief_version DROP NOT NULL,
      ALTER COLUMN category_id DROP NOT NULL;

    ALTER TABLE marketing_schedules ADD COLUMN IF NOT EXISTS slide_count INTEGER;
  `);
};

// konten tanpa brief tidak bisa disimpan di skema lama, jadi ikut dihapus beserta tayangnya
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM marketing_publications WHERE content_id IN (SELECT id FROM marketing_contents WHERE brief_id IS NULL);
    DELETE FROM marketing_contents WHERE brief_id IS NULL;
    ALTER TABLE marketing_contents
      DROP COLUMN IF EXISTS slide_count,
      DROP COLUMN IF EXISTS slides,
      ALTER COLUMN brief_id SET NOT NULL,
      ALTER COLUMN brief_version SET NOT NULL,
      ALTER COLUMN category_id SET NOT NULL;

    ALTER TABLE marketing_schedules DROP COLUMN IF EXISTS slide_count;
  `);
};
