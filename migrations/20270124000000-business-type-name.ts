import type { Migration } from '../src/databases/migrator';

/** Jenis usaha UMKM diganti namanya, karena usaha yang bukan UMKM juga memakainya. Id-nya tetap, jadi cabang tidak berubah */
const rename = (from: string, to: string): Migration => async ({ context }) => {
  await context.sequelize.query(
    "UPDATE flex_params SET value_param = :to, updated_at = now() WHERE type_param = 'BUSINESS_TYPE' AND value_param = :from AND owner_id IS NULL",
    { replacements: { from, to } }
  );
};

export const up = rename('UMKM', 'Layanan & Penjualan');
export const down = rename('Layanan & Penjualan', 'UMKM');
