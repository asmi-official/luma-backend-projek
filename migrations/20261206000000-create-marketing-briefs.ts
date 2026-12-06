import type { Migration } from '../src/databases/migrator';

/**
 * Pemasaran — brief brand yang jadi acuan AI saat membuat caption, gambar, dan video:
 *   marketing_briefs        — satu baris per brand (satu bisnis boleh punya beberapa brand / lini produk)
 *   marketing_brief_assets  — logo & foto asli milik satu brief (1 brief → banyak aset)
 *
 * Brief diubah di baris yang sama dan `version` naik setiap isinya berubah, jadi aset tidak perlu disalin.
 * Konten nanti mencatat brief_id + brief_version yang dipakai saat dibuat.
 *
 * File aset disimpan lewat service documents (tabel files, ref_type FILE_MARKETING_BRIEF_ASSET);
 * file_id + file_url disalin ke sini seperti photo_id + photo_url di products. Aset yang diambil dari
 * Produk memakai foto produk itu (file_id menunjuk file milik produk, bukan salinan).
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_briefs (
      id              UUID PRIMARY KEY,
      brand_name      VARCHAR(150) NOT NULL,
      description     TEXT,
      selling_points  JSONB NOT NULL DEFAULT '[]'::jsonb,
      tone            VARCHAR(50),
      audience        JSONB NOT NULL DEFAULT '{}'::jsonb,
      brand_colors    JSONB NOT NULL DEFAULT '[]'::jsonb,
      hashtags        JSONB NOT NULL DEFAULT '[]'::jsonb,
      rules           JSONB NOT NULL DEFAULT '{}'::jsonb,
      notes           TEXT,
      version         INTEGER NOT NULL DEFAULT 1,
      is_active       BOOLEAN NOT NULL DEFAULT true,
      user_id         UUID NOT NULL,
      owner_id        UUID NOT NULL,
      created_by      VARCHAR(255) NOT NULL,
      updated_by      VARCHAR(255) NOT NULL,
      deleted_by      VARCHAR(255),
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at      TIMESTAMPTZ
    );

    -- nama brand tidak boleh dobel dalam satu bisnis (huruf besar/kecil dianggap sama)
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_brief_owner_name_unique
      ON marketing_briefs (owner_id, lower(brand_name))
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS marketing_brief_assets (
      id          UUID PRIMARY KEY,
      brief_id    UUID NOT NULL,
      kind        VARCHAR(30) NOT NULL,
      name        VARCHAR(150),
      product_id  UUID,
      file_id     UUID,
      file_url    TEXT NOT NULL,
      position    INTEGER NOT NULL DEFAULT 0,
      is_active   BOOLEAN NOT NULL DEFAULT true,
      user_id     UUID NOT NULL,
      owner_id    UUID NOT NULL,
      created_by  VARCHAR(255) NOT NULL,
      updated_by  VARCHAR(255) NOT NULL,
      deleted_by  VARCHAR(255),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at  TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS mkt_brief_asset_brief_idx
      ON marketing_brief_assets (brief_id, position);

    DO $$
    BEGIN
      ALTER TABLE marketing_brief_assets
        ADD CONSTRAINT marketing_brief_assets_brief_id_fkey
        FOREIGN KEY (brief_id) REFERENCES marketing_briefs (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    -- produk dihapus permanen: aset tetap ada (fotonya masih tersimpan), tautannya saja yang lepas
    DO $$
    BEGIN
      ALTER TABLE marketing_brief_assets
        ADD CONSTRAINT marketing_brief_assets_product_id_fkey
        FOREIGN KEY (product_id) REFERENCES products (id)
        ON UPDATE CASCADE ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    DROP TABLE IF EXISTS marketing_brief_assets;
    DROP TABLE IF EXISTS marketing_briefs;
  `);
};
