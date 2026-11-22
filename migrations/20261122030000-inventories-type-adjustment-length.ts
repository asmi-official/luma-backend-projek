import type { Migration } from '../src/databases/migrator';

/**
 * type_of_adjustment nilainya ditentukan frontend (bukan daftar tetap di backend),
 * jadi kolomnya dilonggarkan dari VARCHAR(20) ke VARCHAR(50) supaya label
 * yang lebih panjang tidak ditolak database.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE inventories
      ALTER COLUMN type_of_adjustment TYPE VARCHAR(50);
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  // kembali ke 20 karakter — nilai yang lebih panjang akan ditolak,
  // jadi rollback hanya aman kalau datanya masih pendek
  await sequelize.query(`
    ALTER TABLE inventories
      ALTER COLUMN type_of_adjustment TYPE VARCHAR(20);
  `);
};
