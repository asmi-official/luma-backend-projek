import type { Migration } from '../src/databases/migrator';

/**
 * Pemasaran — akun sosial media tempat konten ditayangkan:
 *   marketing_social_accounts — satu baris per akun (bisa banyak IG / FB / TikTok per owner)
 *
 * Platform-nya diambil dari flex_params (type_param = SOCIAL_PLATFORMS), jadi platform baru
 * (mis. LinkedIn, YouTube) cukup ditambah sebagai data.
 *
 * Login lewat OAuth resmi platform: yang disimpan token (terenkripsi AES-256-GCM, lihat
 * utils/encryption.ts), bukan password. Akun mode manual boleh tanpa token: konten disiapkan
 * lalu diunggah sendiri oleh pemilik.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_social_accounts (
      id                UUID PRIMARY KEY,
      platform_id       UUID NOT NULL,
      account_name      VARCHAR(255) NOT NULL,
      username          VARCHAR(255),
      avatar_url        TEXT,
      external_id       VARCHAR(255),
      access_token      TEXT,
      refresh_token     TEXT,
      token_expires_at  TIMESTAMPTZ,
      scopes            TEXT,
      publish_mode      VARCHAR(20) NOT NULL DEFAULT 'manual',
      status            VARCHAR(20) NOT NULL DEFAULT 'connected',
      last_error        TEXT,
      user_id           UUID NOT NULL,
      owner_id          UUID NOT NULL,
      created_by        VARCHAR(255) NOT NULL,
      updated_by        VARCHAR(255) NOT NULL,
      deleted_by        VARCHAR(255),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at        TIMESTAMPTZ
    );

    -- akun yang sama di platform yang sama tidak bisa dihubungkan dua kali oleh satu owner
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_social_owner_external_unique
      ON marketing_social_accounts (owner_id, platform_id, external_id)
      WHERE deleted_at IS NULL AND external_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS mkt_social_owner_platform_idx
      ON marketing_social_accounts (owner_id, platform_id);

    -- platform tidak bisa dihapus selama masih ada akun yang memakainya
    DO $$
    BEGIN
      ALTER TABLE marketing_social_accounts
        ADD CONSTRAINT marketing_social_accounts_platform_id_fkey
        FOREIGN KEY (platform_id) REFERENCES flex_params (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`DROP TABLE IF EXISTS marketing_social_accounts;`);
};
