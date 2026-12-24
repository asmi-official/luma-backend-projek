import type { Migration } from '../src/databases/migrator';

/**
 * Jatah coba AI: berapa kali usaha ini sudah dijawab 9Router bawaan Luma. 9Router dipakai bersama semua usaha dan
 * kuotanya cepat habis, jadi setelah jatahnya terpakai AI hanya menjawab lewat akun AI milik usaha itu sendiri.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE ai_connector_credentials
      ADD COLUMN IF NOT EXISTS trial_chats INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS trial_insights INTEGER NOT NULL DEFAULT 0;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE ai_connector_credentials
      DROP COLUMN IF EXISTS trial_chats,
      DROP COLUMN IF EXISTS trial_insights;
  `);
};
