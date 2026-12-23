import type { Migration } from '../src/databases/migrator';

/**
 * Cabang yang boleh dikelola karyawan (many to many):
 *   karyawan_branches — satu baris per cabang yang diizinkan owner untuk seorang karyawan
 *
 * Karyawan yang sudah ada mendapat akses ke cabang tempat kerjanya (karyawans.branch_id),
 * dengan user_id (yang memberi izin) = owner.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS karyawan_branches (
      id           UUID PRIMARY KEY,
      karyawan_id  UUID NOT NULL,
      company_id   UUID NOT NULL,
      user_id      UUID NOT NULL,
      owner_id     UUID NOT NULL,
      created_by   VARCHAR(255) NOT NULL,
      updated_by   VARCHAR(255) NOT NULL,
      deleted_by   VARCHAR(255),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at   TIMESTAMPTZ
    );

    CREATE UNIQUE INDEX IF NOT EXISTS karyawan_branches_karyawan_company_unique
      ON karyawan_branches (karyawan_id, company_id)
      WHERE deleted_at IS NULL;

    INSERT INTO karyawan_branches (id, karyawan_id, company_id, user_id, owner_id, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), k.id, k.branch_id, k.owner_id, k.owner_id, 'system', 'system', now(), now()
    FROM karyawans k
    JOIN companies c ON c.id = k.branch_id
    WHERE k.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM karyawan_branches b
        WHERE b.karyawan_id = k.id AND b.company_id = k.branch_id AND b.deleted_at IS NULL
      );
  `);

  const constraints: [name: string, definition: string][] = [
    ['karyawan_branches_karyawan_id_fkey', 'FOREIGN KEY (karyawan_id) REFERENCES karyawans (id) ON DELETE CASCADE'],
    ['karyawan_branches_company_id_fkey', 'FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE'],
  ];

  for (const [name, definition] of constraints) {
    await sequelize.query(`
      DO $$
      BEGIN
        ALTER TABLE karyawan_branches ADD CONSTRAINT ${name} ${definition};
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
  }
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('DROP TABLE IF EXISTS karyawan_branches;');
};
