import type { Migration } from '../src/databases/migrator';

/** marketing_contents.evaluation: pelajaran dari hasil postingan sebelumnya yang dipakai AI saat membuat konten ini */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE marketing_contents ADD COLUMN IF NOT EXISTS evaluation TEXT;');
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE marketing_contents DROP COLUMN IF EXISTS evaluation;');
};
