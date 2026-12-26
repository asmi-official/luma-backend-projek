import type { Migration } from '../src/databases/migrator';

/**
 * Lupa password dengan kode OTP lewat email.
 *   password_resets            — satu baris per kode yang dikirim; kodenya disimpan sebagai hash
 *   users.password_changed_at  — refresh token yang terbit sebelum waktu ini ditolak, supaya perangkat lain ikut keluar
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id          UUID PRIMARY KEY,
      code_hash   VARCHAR(255) NOT NULL,
      attempts    INTEGER NOT NULL DEFAULT 0,
      expires_at  TIMESTAMPTZ NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      user_id     UUID NOT NULL
    );
    CREATE INDEX IF NOT EXISTS password_resets_user_created_idx ON password_resets (user_id, created_at);

    ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE users DROP COLUMN IF EXISTS password_changed_at;
    DROP TABLE IF EXISTS password_resets;
  `);
};
