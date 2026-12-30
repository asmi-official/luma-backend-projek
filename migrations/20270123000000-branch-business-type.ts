import { QueryTypes } from 'sequelize';
import type { Migration } from '../src/databases/migrator';

/**
 * Jenis usaha tiap cabang, dipilih Owner: UMKM, Supply Chain, atau Keduanya. Pilihannya di flex_params (BUSINESS_TYPE).
 * Cabang yang sudah ada menjadi UMKM. DEFAULT di kolomnya membuat versi aplikasi sebelumnya tetap bisa membuat cabang.
 */
export const up: Migration = async ({ context }) => {
  // created_at dibuat berurutan supaya pilihannya bisa ditampilkan dengan urutan ini
  await context.sequelize.query(`
    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'BUSINESS_TYPE', t.name, t.description,
           '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now() + t.position * interval '1 second', now()
    FROM (VALUES
      (0, 'UMKM', 'Melayani pembeli langsung lewat Kasir'),
      (1, 'Supply Chain', 'Memasok pesanan jumlah besar ke usaha lain, misalnya maklon atau distributor'),
      (2, 'Keduanya', 'Melayani pembeli langsung dan memasok usaha lain')
    ) AS t(position, name, description)
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params WHERE type_param = 'BUSINESS_TYPE' AND value_param = t.name AND owner_id IS NULL
    );
  `);

  const [umkm] = await context.sequelize.query<{ id: string }>(
    "SELECT id FROM flex_params WHERE type_param = 'BUSINESS_TYPE' AND value_param = 'UMKM' AND owner_id IS NULL",
    { type: QueryTypes.SELECT }
  );
  await context.sequelize.query(`
    ALTER TABLE companies
      ADD COLUMN IF NOT EXISTS business_type_id UUID NOT NULL DEFAULT '${umkm!.id}'
        CONSTRAINT companies_business_type_id_fkey REFERENCES flex_params (id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE companies DROP COLUMN IF EXISTS business_type_id;
    DELETE FROM flex_params WHERE type_param = 'BUSINESS_TYPE' AND owner_id IS NULL;
  `);
};
