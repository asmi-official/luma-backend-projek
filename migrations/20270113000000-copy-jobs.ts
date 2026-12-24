import type { Migration } from '../src/databases/migrator';

/**
 * Salin produk dan kategori berjalan di latar belakang, dan kabarnya satu baris notifikasi dari mulai sampai selesai.
 *   details   persennya selama berjalan, lalu laporan yang dibuka dari notifikasinya
 *   indeks    satu usaha hanya bisa menjalankan satu salinan produk dan satu salinan kategori, juga saat dua permintaan datang bersamaan
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE notifications ADD COLUMN IF NOT EXISTS details JSONB;
    CREATE UNIQUE INDEX IF NOT EXISTS notifications_copy_running_unique ON notifications (owner_id, type)
      WHERE type IN ('PRODUCT_COPY_RUNNING', 'CATEGORY_COPY_RUNNING');
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS notifications_copy_running_unique;
    ALTER TABLE notifications DROP COLUMN IF EXISTS details;
  `);
};
