import type { Migration } from '../src/databases/migrator';

/**
 * AI Connect — secret key Middleware AI milik setiap bisnis:
 *   ai_connector_credentials — satu baris per owner (bisnis)
 *
 * Owner menempel secret key (msk_...) dari halaman Profil web middleware-nya, jadi akun middleware
 * yang dipakai Luma SAMA dengan yang dia pakai login di web middleware (login Gemini, skill, memori
 * langsung berlaku di keduanya), dan setiap bisnis tetap terpisah karena key-nya berbeda.
 * Key disimpan TERENKRIPSI (AES-256-GCM, utils/encryption.ts), seperti credential payment gateway.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS ai_connector_credentials (
      id               UUID PRIMARY KEY,
      api_key          TEXT NOT NULL,
      key_prefix       VARCHAR(16) NOT NULL,
      is_connected     BOOLEAN NOT NULL DEFAULT true,
      last_error       TEXT,
      last_checked_at  TIMESTAMPTZ,
      user_id          UUID NOT NULL,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      deleted_by       VARCHAR(255),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at       TIMESTAMPTZ
    );

    -- satu bisnis satu secret key aktif
    CREATE UNIQUE INDEX IF NOT EXISTS ai_connector_credentials_owner_unique
      ON ai_connector_credentials (owner_id)
      WHERE deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`DROP TABLE IF EXISTS ai_connector_credentials;`);
};
