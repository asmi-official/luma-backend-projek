import type { Migration } from '../src/databases/migrator';

/**
 * Video panjang dari banyak adegan (mis. 60 detik = 7 klip 8 detik + 1 klip 4 detik):
 *   marketing_content_scenes — satu baris per adegan: peran di cerita, durasi, visual, dialog, teks layar, prompt Veo,
 *                              apakah foto produk dilampirkan, status & jumlah percobaan, dan file klipnya. Klip hanya
 *                              bahan: yang diposting tetap video akhir hasil sambungan di marketing_contents.result_url
 *   marketing_contents       — + story_template (drama_dialog | product_showcase), consistency_guide (tokoh & gaya yang
 *                              ditempel ke setiap prompt supaya tampilan tidak berubah antar-klip), with_text_overlay
 *   marketing_schedules      — + story_template, with_text_overlay untuk konten video jadwal
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS marketing_content_scenes (
      id              UUID PRIMARY KEY,
      content_id      UUID NOT NULL REFERENCES marketing_contents (id) ON DELETE CASCADE,
      position        INTEGER NOT NULL,
      title           VARCHAR(100) NOT NULL,
      duration_sec    INTEGER NOT NULL,
      visual          TEXT,
      dialog          TEXT,
      speaker         VARCHAR(50),
      on_screen_text  VARCHAR(150),
      prompt          TEXT NOT NULL,
      uses_product    BOOLEAN NOT NULL DEFAULT false,
      status          VARCHAR(20) NOT NULL DEFAULT 'pending',
      attempts        INTEGER NOT NULL DEFAULT 0,
      clip_file_id    UUID,
      clip_url        TEXT,
      model           VARCHAR(100),
      error           TEXT,
      started_at      TIMESTAMPTZ,
      finished_at     TIMESTAMPTZ,
      created_by      VARCHAR(255) NOT NULL,
      updated_by      VARCHAR(255) NOT NULL,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS mkt_content_scene_position_unique ON marketing_content_scenes (content_id, position);

    ALTER TABLE marketing_contents
      ADD COLUMN IF NOT EXISTS story_template VARCHAR(30),
      ADD COLUMN IF NOT EXISTS consistency_guide JSONB,
      ADD COLUMN IF NOT EXISTS with_text_overlay BOOLEAN NOT NULL DEFAULT true;

    ALTER TABLE marketing_schedules
      ADD COLUMN IF NOT EXISTS story_template VARCHAR(30),
      ADD COLUMN IF NOT EXISTS with_text_overlay BOOLEAN NOT NULL DEFAULT true;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE marketing_schedules DROP COLUMN IF EXISTS story_template, DROP COLUMN IF EXISTS with_text_overlay;
    ALTER TABLE marketing_contents
      DROP COLUMN IF EXISTS story_template,
      DROP COLUMN IF EXISTS consistency_guide,
      DROP COLUMN IF EXISTS with_text_overlay;
    DROP TABLE IF EXISTS marketing_content_scenes;
  `);
};
