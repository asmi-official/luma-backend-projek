import type { Migration } from '../src/databases/migrator';

/**
 * Backsound video: satu musik instrumental (dibuat AI sekali per konten) di bawah seluruh video, dengan tingkat per adegan.
 *   marketing_contents       — + with_music, music_prompt (suasana musik dari storyboard), music_file_id / music_url (file musiknya,
 *                              disimpan supaya menyambung ulang tidak membuat musik lagi)
 *   marketing_schedules      — + with_music untuk konten video jadwal
 *   marketing_content_scenes — + music_level: full (pembuka, close-up produk, ajakan beli), soft (ada ucapan), none (hening)
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS with_music BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS music_prompt TEXT,
      ADD COLUMN IF NOT EXISTS music_file_id UUID,
      ADD COLUMN IF NOT EXISTS music_url TEXT;

    ALTER TABLE marketing_schedules
      ADD COLUMN IF NOT EXISTS with_music BOOLEAN NOT NULL DEFAULT true;

    ALTER TABLE marketing_content_scenes
      ADD COLUMN IF NOT EXISTS music_level VARCHAR(10) NOT NULL DEFAULT 'soft';
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_content_scenes DROP COLUMN IF EXISTS music_level;
    ALTER TABLE marketing_schedules DROP COLUMN IF EXISTS with_music;
    ALTER TABLE marketing_contents
      DROP COLUMN IF EXISTS with_music,
      DROP COLUMN IF EXISTS music_prompt,
      DROP COLUMN IF EXISTS music_file_id,
      DROP COLUMN IF EXISTS music_url;
  `);
};
