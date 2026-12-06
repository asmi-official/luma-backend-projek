import type { Migration } from '../src/databases/migrator';

// konten yang dibuat sendiri dari menu Konten (tanpa jadwal) juga punya tayang ke akun yang dipilih pengguna
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`ALTER TABLE marketing_publications ALTER COLUMN schedule_id DROP NOT NULL;`);
};

// tayang tanpa jadwal dihapus dulu supaya kolomnya bisa wajib lagi
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM marketing_publications WHERE schedule_id IS NULL;
    ALTER TABLE marketing_publications ALTER COLUMN schedule_id SET NOT NULL;
  `);
};
