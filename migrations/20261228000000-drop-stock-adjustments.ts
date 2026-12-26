import type { Migration } from '../src/databases/migrator';

/**
 * Fitur penyesuaian stok produk dihapus: tabel inventories sekarang hanya berisi stok masuk (belanja).
 *
 * Baris penyesuaian lama (product_id terisi) dihapus PERMANEN beserta kolomnya. Baris itu murni catatan:
 * tidak pernah mengubah products.stock maupun sisa stok masuk.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM inventories WHERE name IS NULL;

    ALTER TABLE inventories DROP CONSTRAINT IF EXISTS inventories_kind_check;
    DROP INDEX IF EXISTS inventories_owner_product_idx;
    ALTER TABLE inventories
      DROP COLUMN IF EXISTS product_id,
      DROP COLUMN IF EXISTS type_of_adjustment,
      DROP COLUMN IF EXISTS reason,
      DROP COLUMN IF EXISTS status_document,
      ALTER COLUMN name SET NOT NULL,
      ALTER COLUMN unit_id SET NOT NULL,
      ALTER COLUMN remaining_stock SET NOT NULL;

    CREATE INDEX IF NOT EXISTS inventories_owner_name_idx ON inventories (owner_id, name, created_at);
  `);
};

// mengembalikan kolomnya saja, data penyesuaian yang sudah dihapus tidak bisa kembali
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP INDEX IF EXISTS inventories_owner_name_idx;

    ALTER TABLE inventories
      ALTER COLUMN name DROP NOT NULL,
      ALTER COLUMN unit_id DROP NOT NULL,
      ALTER COLUMN remaining_stock DROP NOT NULL,
      ADD COLUMN IF NOT EXISTS product_id UUID REFERENCES products (id) ON UPDATE CASCADE ON DELETE RESTRICT,
      ADD COLUMN IF NOT EXISTS type_of_adjustment VARCHAR(50) NOT NULL DEFAULT 'Tambah Stok',
      ADD COLUMN IF NOT EXISTS reason VARCHAR(255) NOT NULL DEFAULT 'Stok Masuk',
      ADD COLUMN IF NOT EXISTS status_document VARCHAR(20) NOT NULL DEFAULT 'Selesai';
    ALTER TABLE inventories
      ALTER COLUMN type_of_adjustment DROP DEFAULT,
      ALTER COLUMN reason DROP DEFAULT,
      ALTER COLUMN status_document SET DEFAULT 'Draft';

    CREATE INDEX IF NOT EXISTS inventories_owner_product_idx ON inventories (owner_id, product_id);
    ALTER TABLE inventories ADD CONSTRAINT inventories_kind_check
      CHECK (product_id IS NOT NULL OR (name IS NOT NULL AND unit_id IS NOT NULL AND remaining_stock IS NOT NULL));
  `);
};
