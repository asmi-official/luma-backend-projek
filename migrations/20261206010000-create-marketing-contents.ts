import type { Migration } from '../src/databases/migrator';

/**
 * Pemasaran — Pustaka Aset & konten buatan AI:
 *   marketing_asset_folders       — folder aset per bisnis (nama unik per bisnis)
 *   marketing_assets              — gambar / video di dalam folder (file lewat service documents)
 *   marketing_contents            — konten hasil AI: gambar + caption, menunggu disetujui
 *   marketing_content_references  — aset yang dipakai sebagai referensi GAYA editing sebuah konten
 *
 * Gambar meniru gaya editing referensi (layout, tipografi, efek), tetapi warnanya selalu warna brand
 * dari brief. Kategori hanya mengarahkan caption, tidak ikut ke gambar.
 *
 * Seed flex_params (global, owner_id kosong; dibuat atas nama user pemilik menu PEMASARAN):
 *   CONTENT_FORMATS     — ukuran hasil (value_param = "lebarxtinggi")
 *   CONTENT_CATEGORIES  — kategori bawaan; bisnis menambah kategorinya sendiri (owner_id terisi)
 *   MENU_APP_LUMA       — menu "Pustaka Aset" & "Kategori Konten" di bawah PEMASARAN. Akses menu
 *                         "Kategori Konten" sekaligus izin membuat/mengubah kategori bagi role non-Owner
 * Seed dilewati bila menu PEMASARAN belum ada (database baru: isi lewat menu Data Master).
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_asset_folders (
      id          UUID PRIMARY KEY,
      name        VARCHAR(100) NOT NULL,
      user_id     UUID NOT NULL,
      owner_id    UUID NOT NULL,
      created_by  VARCHAR(255) NOT NULL,
      updated_by  VARCHAR(255) NOT NULL,
      deleted_by  VARCHAR(255),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at  TIMESTAMPTZ
    );

    -- nama folder tidak boleh dobel dalam satu bisnis (huruf besar/kecil dianggap sama)
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_asset_folder_owner_name_unique
      ON marketing_asset_folders (owner_id, lower(name))
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS marketing_assets (
      id                  UUID PRIMARY KEY,
      folder_id           UUID NOT NULL,
      name                VARCHAR(150) NOT NULL,
      media_type          VARCHAR(10) NOT NULL,
      mime_type           VARCHAR(100) NOT NULL,
      file_id             UUID NOT NULL,
      file_url            TEXT NOT NULL,
      thumbnail_file_id   UUID,
      thumbnail_url       TEXT,
      user_id             UUID NOT NULL,
      owner_id            UUID NOT NULL,
      created_by          VARCHAR(255) NOT NULL,
      updated_by          VARCHAR(255) NOT NULL,
      deleted_by          VARCHAR(255),
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at          TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS mkt_asset_owner_folder_idx
      ON marketing_assets (owner_id, folder_id, created_at);

    DO $$
    BEGIN
      ALTER TABLE marketing_assets
        ADD CONSTRAINT marketing_assets_folder_id_fkey
        FOREIGN KEY (folder_id) REFERENCES marketing_asset_folders (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS marketing_contents (
      id               UUID PRIMARY KEY,
      brief_id         UUID NOT NULL,
      brief_version    INTEGER NOT NULL,
      platform_id      UUID NOT NULL,
      format_id        UUID NOT NULL,
      category_id      UUID NOT NULL,
      prompt           TEXT NOT NULL,
      brand_colors     JSONB NOT NULL DEFAULT '[]'::jsonb,
      status           VARCHAR(20) NOT NULL DEFAULT 'queued',
      style_notes      TEXT,
      image_prompt     TEXT,
      image_model      VARCHAR(100),
      result_file_id   UUID,
      result_url       TEXT,
      caption          TEXT,
      error            TEXT,
      started_at       TIMESTAMPTZ,
      finished_at      TIMESTAMPTZ,
      reviewed_at      TIMESTAMPTZ,
      reviewed_by      VARCHAR(255),
      user_id          UUID NOT NULL,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      deleted_by       VARCHAR(255),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at       TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS mkt_content_owner_status_idx
      ON marketing_contents (owner_id, status, created_at);

    -- antrean worker: konten yang menunggu diproses, urut paling lama
    CREATE INDEX IF NOT EXISTS mkt_content_queue_idx
      ON marketing_contents (status, created_at)
      WHERE deleted_at IS NULL;

    DO $$
    BEGIN
      ALTER TABLE marketing_contents
        ADD CONSTRAINT marketing_contents_brief_id_fkey
        FOREIGN KEY (brief_id) REFERENCES marketing_briefs (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE marketing_contents
        ADD CONSTRAINT marketing_contents_platform_id_fkey
        FOREIGN KEY (platform_id) REFERENCES flex_params (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE marketing_contents
        ADD CONSTRAINT marketing_contents_format_id_fkey
        FOREIGN KEY (format_id) REFERENCES flex_params (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE marketing_contents
        ADD CONSTRAINT marketing_contents_category_id_fkey
        FOREIGN KEY (category_id) REFERENCES flex_params (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    CREATE TABLE IF NOT EXISTS marketing_content_references (
      id          UUID PRIMARY KEY,
      content_id  UUID NOT NULL,
      asset_id    UUID NOT NULL,
      position    INTEGER NOT NULL DEFAULT 0,
      created_by  VARCHAR(255) NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS mkt_content_ref_content_idx
      ON marketing_content_references (content_id, position);

    DO $$
    BEGIN
      ALTER TABLE marketing_content_references
        ADD CONSTRAINT marketing_content_references_content_id_fkey
        FOREIGN KEY (content_id) REFERENCES marketing_contents (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    -- aset dihapus permanen: catatan referensinya ikut hilang (aset biasanya hanya soft delete)
    DO $$
    BEGIN
      ALTER TABLE marketing_content_references
        ADD CONSTRAINT marketing_content_references_asset_id_fkey
        FOREIGN KEY (asset_id) REFERENCES marketing_assets (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);

  await sequelize.query(`
    WITH seeder AS (
      SELECT id AS header_id, user_id
      FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'PEMASARAN' AND deleted_at IS NULL
      LIMIT 1
    ),
    seeds (type_param, value_param, description, level, is_menu) AS (
      VALUES
        ('CONTENT_FORMATS', '1080x1080', 'Feed 1:1', 1, false),
        ('CONTENT_FORMATS', '1080x1350', 'Feed 4:5', 1, false),
        ('CONTENT_FORMATS', '1080x1920', 'Story / Reels 9:16', 1, false),
        ('CONTENT_CATEGORIES', 'Formal', 'Bahasa Indonesia baku dan sopan, tanpa bahasa gaul dan tanpa emoji. Cocok untuk pengumuman resmi.', 1, false),
        ('CONTENT_CATEGORIES', 'Santai', 'Bahasa akrab sehari-hari dengan kalimat pendek, boleh 1-3 emoji yang relevan.', 1, false),
        ('CONTENT_CATEGORIES', 'Promo', 'Fokus pada penawaran (harga, diskon, batas waktu) dan tutup dengan ajakan membeli yang jelas.', 1, false),
        ('CONTENT_CATEGORIES', 'Edukasi', 'Beri tips atau penjelasan yang bermanfaat dan informatif, ajakan membeli cukup halus di akhir.', 1, false),
        ('CONTENT_CATEGORIES', 'Ucapan', 'Ucapan momen atau hari raya yang hangat dan tulus, tidak berjualan secara langsung.', 1, false),
        ('MENU_APP_LUMA', 'Pustaka Aset', 'Folder gambar dan video yang bisa dipilih sebagai referensi gaya konten AI', 2, true),
        ('MENU_APP_LUMA', 'Kategori Konten', 'Kategori caption konten AI. Role dengan menu ini boleh membuat dan mengubah kategori', 2, true)
    )
    INSERT INTO flex_params (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), s.type_param, s.value_param, s.description, seeder.user_id,
           CASE WHEN s.is_menu THEN seeder.header_id END, s.level, true, 'system', 'system', now(), now()
    FROM seeds s
    CROSS JOIN seeder
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params f
      WHERE f.type_param = s.type_param AND f.value_param = s.value_param
        AND f.owner_id IS NULL AND f.deleted_at IS NULL
    );
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    DROP TABLE IF EXISTS marketing_content_references;
    DROP TABLE IF EXISTS marketing_contents;
    DROP TABLE IF EXISTS marketing_assets;
    DROP TABLE IF EXISTS marketing_asset_folders;

    DELETE FROM flex_params
    WHERE created_by = 'system' AND owner_id IS NULL AND (
      type_param IN ('CONTENT_FORMATS', 'CONTENT_CATEGORIES')
      OR (type_param = 'MENU_APP_LUMA' AND value_param IN ('Pustaka Aset', 'Kategori Konten'))
    );
  `);
};
