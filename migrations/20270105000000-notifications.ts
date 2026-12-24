import type { Migration } from '../src/databases/migrator';

/**
 * Semua notifikasi di satu tabel, dibedakan lewat type; jenis baru cukup memakai type baru.
 *   menu      menu yang dibuka saat diklik, sekaligus penentu siapa yang boleh melihatnya
 *   user_id   hanya diisi kalau untuk satu orang
 *   read_by   user yang sudah membaca, karena satu notifikasi dilihat banyak orang
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id            UUID PRIMARY KEY,
      type          VARCHAR(50) NOT NULL,
      title         VARCHAR(150) NOT NULL,
      message       TEXT NOT NULL,
      menu          VARCHAR(100) NOT NULL,
      reference_id  UUID,
      company_id    UUID,
      owner_id      UUID NOT NULL,
      user_id       UUID,
      read_by       UUID[] NOT NULL DEFAULT '{}',
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS notifications_owner_created_idx ON notifications (owner_id, created_at);
    -- untuk worker: mencari yang sudah pernah dikirim, dan menghapus yang sudah lama
    CREATE INDEX IF NOT EXISTS notifications_reference_idx ON notifications (reference_id, type);
    CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications (created_at);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP TABLE IF EXISTS notifications;');
};
