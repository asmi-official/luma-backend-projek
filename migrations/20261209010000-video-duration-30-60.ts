import type { Migration } from '../src/databases/migrator';

// durasi video kini 30, 45, atau 60 detik (format cerita yang sama untuk semua video): jadwal video lama yang lebih
// pendek dinaikkan ke 30 detik supaya konten berikutnya memakai durasi yang berlaku
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE marketing_schedules SET duration_sec = 30, updated_at = now()
    WHERE media_type = 'video' AND (duration_sec IS NULL OR duration_sec < 30);
  `);
};

// durasi lama tidak tersimpan, jadi tidak dikembalikan
export const down: Migration = async () => {};
