import type { Migration } from '../src/databases/migrator';

/**
 * Pemasaran — konten otomatis berdasarkan jadwal tayang:
 *   marketing_schedules            — jadwal per bisnis: brief, kategori, tema (opsional), pengulangan & jam tayang (WIB)
 *   marketing_schedule_accounts    — akun sosial media yang BOLEH dipakai jadwal itu
 *   marketing_schedule_references  — aset Pustaka Aset sebagai referensi gaya editing (opsional)
 *   marketing_publications         — satu tayang di satu akun: waktu, konten, status posting, link post
 *   marketing_contents             — + schedule_id & scheduled_at (konten dibuat worker, satu per platform per tayang)
 *
 * Status publikasi hanya tahap posting (pending, publishing, published, failed, skipped, cancelled, manual);
 * "sedang dibuat" / "menunggu persetujuan" dibaca dari status kontennya.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_schedules (
      id                UUID PRIMARY KEY,
      name              VARCHAR(150) NOT NULL,
      brief_id          UUID NOT NULL REFERENCES marketing_briefs (id),
      category_id       UUID NOT NULL REFERENCES flex_params (id),
      theme             TEXT,
      repeat_type       VARCHAR(10) NOT NULL,
      days_of_week      JSONB NOT NULL DEFAULT '[]'::jsonb,
      publish_times     JSONB NOT NULL DEFAULT '[]'::jsonb,
      start_date        DATE NOT NULL,
      end_date          DATE,
      require_approval  BOOLEAN NOT NULL DEFAULT true,
      is_active         BOOLEAN NOT NULL DEFAULT true,
      user_id           UUID NOT NULL,
      owner_id          UUID NOT NULL,
      created_by        VARCHAR(255) NOT NULL,
      updated_by        VARCHAR(255) NOT NULL,
      deleted_by        VARCHAR(255),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at        TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS mkt_schedule_owner_idx ON marketing_schedules (owner_id) WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS marketing_schedule_accounts (
      id                 UUID PRIMARY KEY,
      schedule_id        UUID NOT NULL REFERENCES marketing_schedules (id) ON DELETE CASCADE,
      social_account_id  UUID NOT NULL REFERENCES marketing_social_accounts (id),
      created_by         VARCHAR(255) NOT NULL,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (schedule_id, social_account_id)
    );

    CREATE TABLE IF NOT EXISTS marketing_schedule_references (
      id           UUID PRIMARY KEY,
      schedule_id  UUID NOT NULL REFERENCES marketing_schedules (id) ON DELETE CASCADE,
      asset_id     UUID NOT NULL REFERENCES marketing_assets (id),
      position     INTEGER NOT NULL DEFAULT 0,
      created_by   VARCHAR(255) NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES marketing_schedules (id),
      ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

    -- satu konten per platform per tayang: worker perencana bisa jalan berulang tanpa membuat dobel
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_content_schedule_slot_unique
      ON marketing_contents (schedule_id, scheduled_at, platform_id)
      WHERE schedule_id IS NOT NULL AND deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS marketing_publications (
      id                 UUID PRIMARY KEY,
      schedule_id        UUID NOT NULL REFERENCES marketing_schedules (id),
      content_id         UUID REFERENCES marketing_contents (id),
      social_account_id  UUID NOT NULL REFERENCES marketing_social_accounts (id),
      scheduled_at       TIMESTAMPTZ NOT NULL,
      status             VARCHAR(20) NOT NULL DEFAULT 'pending',
      external_post_id   VARCHAR(255),
      permalink          TEXT,
      error              TEXT,
      attempts           INTEGER NOT NULL DEFAULT 0,
      published_at       TIMESTAMPTZ,
      user_id            UUID NOT NULL,
      owner_id           UUID NOT NULL,
      created_by         VARCHAR(255) NOT NULL,
      updated_by         VARCHAR(255) NOT NULL,
      deleted_by         VARCHAR(255),
      created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at         TIMESTAMPTZ
    );

    -- satu tayang per akun per waktu; yang dibatalkan tidak menghalangi tayang baru di waktu yang sama
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_publication_slot_unique
      ON marketing_publications (schedule_id, social_account_id, scheduled_at)
      WHERE status <> 'cancelled' AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS mkt_publication_due_idx
      ON marketing_publications (scheduled_at) WHERE status = 'pending' AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS mkt_publication_owner_idx
      ON marketing_publications (owner_id, scheduled_at) WHERE deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS marketing_publications;
    DROP INDEX IF EXISTS mkt_content_schedule_slot_unique;
    ALTER TABLE marketing_contents DROP COLUMN IF EXISTS schedule_id, DROP COLUMN IF EXISTS scheduled_at;
    DROP TABLE IF EXISTS marketing_schedule_references;
    DROP TABLE IF EXISTS marketing_schedule_accounts;
    DROP TABLE IF EXISTS marketing_schedules;
  `);
};
