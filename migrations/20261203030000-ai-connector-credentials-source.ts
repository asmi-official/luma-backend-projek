import type { Migration } from '../src/databases/migrator';

/**
 * ai_connector_credentials:
 *   source           — own: Owner menempel secret key akun web middleware-nya sendiri
 *                      automatic: Luma mendaftarkan akun middleware untuk bisnis ini & membuat key-nya
 *   account_email    — email akun middleware otomatis (bukan email asli Owner)
 *   account_password — password akun otomatis, TERENKRIPSI. Dipakai bila key-nya hilang/dihapus:
 *                      Luma login ulang & membuat key baru tanpa bertanya ke Owner
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE ai_connector_credentials
      ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'own',
      ADD COLUMN IF NOT EXISTS account_email VARCHAR(255),
      ADD COLUMN IF NOT EXISTS account_password TEXT;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE ai_connector_credentials
      DROP COLUMN IF EXISTS account_password,
      DROP COLUMN IF EXISTS account_email,
      DROP COLUMN IF EXISTS source;
  `);
};
