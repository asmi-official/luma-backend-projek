import type { Migration } from '../src/databases/migrator';

// persetujuan konten kini mengikuti cara tayang akun (manual = disetujui dulu, otomatis = langsung tayang), bukan
// per jadwal: kolom require_approval tidak dipakai lagi dan diseragamkan false
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`UPDATE marketing_schedules SET require_approval = false, updated_at = now() WHERE require_approval = true;`);
};

// pilihan per jadwal sebelumnya tidak tersimpan, jadi tidak dikembalikan
export const down: Migration = async () => {};
