import type { Migration } from '../src/databases/migrator';

/**
 * marketing_social_accounts:
 *   is_active       — false = akun diabaikan saat posting otomatis (tetap tersimpan & bisa diaktifkan lagi)
 *   last_checked_at — terakhir kali koneksi ke platform dites (create, update, cek manual, refresh token)
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE marketing_social_accounts
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;

    -- worker auto-refresh mencari token yang hampir habis
    CREATE INDEX IF NOT EXISTS mkt_social_token_expires_idx
      ON marketing_social_accounts (token_expires_at)
      WHERE deleted_at IS NULL AND access_token IS NOT NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    DROP INDEX IF EXISTS mkt_social_token_expires_idx;
    ALTER TABLE marketing_social_accounts
      DROP COLUMN IF EXISTS last_checked_at,
      DROP COLUMN IF EXISTS is_active;
  `);
};
