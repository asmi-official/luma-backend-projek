import type { Migration } from '../src/databases/migrator';

/**
 * Modul Bantuan & Masukan (laporan bug, kendala teknis, permintaan fitur, masukan lain dari pengguna):
 *   feedbacks                  — laporan: nomor, tipe, judul, modul terkait, detail, status, lampiran
 *   feedback_status_histories  — jejak perubahan status (Diajukan → Ditinjau → Diproses → Selesai / Tidak Dilanjutkan)
 *   feedback_responses         — tanggapan Tim Dukungan LUMA
 *
 * Nama, tipe & ukuran lampiran disalin ke feedbacks (snapshot), karena tabel files tidak menyimpan ukuran.
 * FK dibuat manual di sini — alasan yang sama seperti modul purchases.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS feedbacks (
      id               UUID PRIMARY KEY,
      feedback_number  VARCHAR(100) NOT NULL,
      type             VARCHAR(20) NOT NULL,
      title            VARCHAR(150) NOT NULL,
      module           VARCHAR(100) NOT NULL,
      details          TEXT NOT NULL,
      status           VARCHAR(20) NOT NULL DEFAULT 'submitted',
      attachment_id    VARCHAR(255),
      attachment_url   VARCHAR(255),
      attachment_name  VARCHAR(255),
      attachment_type  VARCHAR(100),
      attachment_size  INTEGER,
      reporter_name    VARCHAR(255) NOT NULL,
      user_id          UUID NOT NULL,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      deleted_by       VARCHAR(255),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at       TIMESTAMPTZ
    );

    -- nomor laporan unik per owner, hanya untuk laporan yang belum dihapus
    CREATE UNIQUE INDEX IF NOT EXISTS feedbacks_owner_number_unique
      ON feedbacks (owner_id, feedback_number)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS feedbacks_owner_created_idx
      ON feedbacks (owner_id, created_at);

    CREATE TABLE IF NOT EXISTS feedback_status_histories (
      id           UUID PRIMARY KEY,
      feedback_id  UUID NOT NULL,
      status       VARCHAR(20) NOT NULL,
      note         TEXT,
      user_id      UUID,
      owner_id     UUID NOT NULL,
      created_by   VARCHAR(255) NOT NULL,
      updated_by   VARCHAR(255) NOT NULL,
      deleted_by   VARCHAR(255),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at   TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS feedback_status_histories_feedback_idx
      ON feedback_status_histories (feedback_id);

    CREATE TABLE IF NOT EXISTS feedback_responses (
      id           UUID PRIMARY KEY,
      feedback_id  UUID NOT NULL,
      author_name  VARCHAR(255) NOT NULL,
      message      TEXT NOT NULL,
      user_id      UUID,
      owner_id     UUID NOT NULL,
      created_by   VARCHAR(255) NOT NULL,
      updated_by   VARCHAR(255) NOT NULL,
      deleted_by   VARCHAR(255),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at   TIMESTAMPTZ
    );

    CREATE INDEX IF NOT EXISTS feedback_responses_feedback_idx
      ON feedback_responses (feedback_id);

    -- riwayat status & tanggapan ikut terhapus kalau laporannya dihapus permanen
    DO $$
    BEGIN
      ALTER TABLE feedback_status_histories
        ADD CONSTRAINT feedback_status_histories_feedback_id_fkey
        FOREIGN KEY (feedback_id) REFERENCES feedbacks (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE feedback_responses
        ADD CONSTRAINT feedback_responses_feedback_id_fkey
        FOREIGN KEY (feedback_id) REFERENCES feedbacks (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  // tabel anak dibuang duluan karena menunjuk ke feedbacks
  await sequelize.query(`
    DROP TABLE IF EXISTS feedback_responses;
    DROP TABLE IF EXISTS feedback_status_histories;
    DROP TABLE IF EXISTS feedbacks;
  `);
};
