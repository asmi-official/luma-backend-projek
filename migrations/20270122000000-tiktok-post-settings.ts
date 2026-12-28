import type { Migration } from '../src/databases/migrator';

/**
 * TikTok mewajibkan pengguna memilih sendiri privasi, interaksi, dan label iklan setiap postingan. Pilihannya disimpan
 * di marketing_publications.tiktok_settings; kosong = belum diatur, jadi belum boleh diposting
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE marketing_publications ADD COLUMN IF NOT EXISTS tiktok_settings JSONB;');
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE marketing_publications DROP COLUMN IF EXISTS tiktok_settings;');
};
