import type { Migration } from '../src/databases/migrator';

// jadwal tayang baru bawaannya langsung tayang (konten tidak perlu disetujui); persetujuan hanya bila diminta
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`ALTER TABLE marketing_schedules ALTER COLUMN require_approval SET DEFAULT false;`);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`ALTER TABLE marketing_schedules ALTER COLUMN require_approval SET DEFAULT true;`);
};
