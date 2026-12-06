import type { Migration } from '../src/databases/migrator';

/**
 * Konten video: media_type (image | video) dan durasi untuk konten & jadwal tayang. Video dibuat AI per klip
 * ±8 detik (Veo lewat akun Gemini di middleware) lalu disambung, jadi durasinya kelipatan 8 (8, 16, 24 detik).
 * Konten video juga menyimpan gambar pratinjau (frame dari videonya) untuk kartu konten.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(10) NOT NULL DEFAULT 'image',
      ADD COLUMN IF NOT EXISTS duration_sec INTEGER,
      ADD COLUMN IF NOT EXISTS thumbnail_file_id UUID,
      ADD COLUMN IF NOT EXISTS thumbnail_url TEXT;

    ALTER TABLE marketing_schedules
      ADD COLUMN IF NOT EXISTS media_type VARCHAR(10) NOT NULL DEFAULT 'image',
      ADD COLUMN IF NOT EXISTS duration_sec INTEGER;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_schedules DROP COLUMN IF EXISTS media_type, DROP COLUMN IF EXISTS duration_sec;
    ALTER TABLE marketing_contents
      DROP COLUMN IF EXISTS media_type,
      DROP COLUMN IF EXISTS duration_sec,
      DROP COLUMN IF EXISTS thumbnail_file_id,
      DROP COLUMN IF EXISTS thumbnail_url;
  `);
};
