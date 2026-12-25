import type { Migration } from '../src/databases/migrator';

/**
 * Menu Audiens:
 *   marketing_audience_snapshots : angka dan demografi satu akun sosial media, satu baris per hari (WIB). Platform hanya
 *                                  memberi keadaan saat ini, jadi riwayatnya harus disimpan sendiri
 *   marketing_publications       : + insights, hasil satu postingan (jangkauan, suka, komentar, dan seterusnya)
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_audience_snapshots (
      id                UUID PRIMARY KEY,
      social_account_id UUID NOT NULL REFERENCES marketing_social_accounts (id) ON UPDATE CASCADE ON DELETE CASCADE,
      snapshot_date     DATE NOT NULL,
      status            VARCHAR(20) NOT NULL,
      followers         INTEGER,
      reach             INTEGER,
      views             INTEGER,
      interactions      INTEGER,
      demographics      JSONB NOT NULL DEFAULT '{}',
      owner_id          UUID NOT NULL,
      company_id        UUID,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_audience_account_date_unique ON marketing_audience_snapshots (social_account_id, snapshot_date);
    CREATE INDEX IF NOT EXISTS mkt_audience_owner_idx ON marketing_audience_snapshots (owner_id, company_id);

    ALTER TABLE marketing_publications
      ADD COLUMN IF NOT EXISTS insights JSONB,
      ADD COLUMN IF NOT EXISTS insights_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS mkt_publication_account_published_idx
      ON marketing_publications (social_account_id, published_at)
      WHERE status = 'published' AND deleted_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS mkt_publication_account_published_idx;
    ALTER TABLE marketing_publications
      DROP COLUMN IF EXISTS insights,
      DROP COLUMN IF EXISTS insights_at;
    DROP TABLE IF EXISTS marketing_audience_snapshots;
  `);
};
