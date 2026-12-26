import type { Migration } from '../src/databases/migrator';

/**
 * Menghubungkan inventory dengan produk (many to many):
 *   flex_params (UNIT) — master satuan (kg, gram, liter, ...) + kolom conversion ke satuan dasarnya (header_id)
 *   inventories        — sekarang juga menyimpan stok masuk: satu baris per belanja, mis. Beras 100 kg.
 *                        remaining_stock = sisanya. Belanja berikutnya jadi baris baru, supaya yang lama habis dulu.
 *                        Baris penyesuaian stok produk yang lama (product_id terisi) tidak berubah
 *   inventory_items    — produk mana saja yang memakai stok masuk itu, dan takarannya per 1 produk
 *
 * FK dibuat manual di sini — alasan yang sama seperti modul purchases.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    ALTER TABLE flex_params ADD COLUMN IF NOT EXISTS conversion NUMERIC(18,8);

    -- satuan dasar: header_id kosong, conversion 1
    INSERT INTO flex_params
      (id, type_param, value_param, description, conversion, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'UNIT', v.value_param, v.description, 1,
           '00000000-0000-0000-0000-000000000000', 1, true, 'system', 'system', now(), now()
    FROM (VALUES
      ('kg', 'Kilogram'), ('liter', 'Liter'), ('pcs', 'Pieces'), ('porsi', 'Porsi'), ('butir', 'Butir'),
      ('ikat', 'Ikat'), ('lembar', 'Lembar'), ('bungkus', 'Bungkus'), ('botol', 'Botol'), ('kaleng', 'Kaleng'),
      ('karung', 'Karung')
    ) AS v(value_param, description)
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params f WHERE f.type_param = 'UNIT' AND f.value_param = v.value_param AND f.owner_id IS NULL
    );

    -- satuan turunan: 1 satuan ini = conversion x satuan dasar
    INSERT INTO flex_params
      (id, type_param, value_param, description, conversion, header_id, user_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'UNIT', v.value_param, v.description, v.conversion, base.id,
           '00000000-0000-0000-0000-000000000000', 2, true, 'system', 'system', now(), now()
    FROM (VALUES
      ('gram', 'Gram', 0.001, 'kg'), ('ons', 'Ons', 0.1, 'kg'), ('ml', 'Mililiter', 0.001, 'liter'),
      ('lusin', 'Lusin', 12, 'pcs')
    ) AS v(value_param, description, conversion, base)
    JOIN flex_params base ON base.type_param = 'UNIT' AND base.value_param = v.base AND base.owner_id IS NULL
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params f WHERE f.type_param = 'UNIT' AND f.value_param = v.value_param AND f.owner_id IS NULL
    );

    ALTER TABLE inventories ALTER COLUMN product_id DROP NOT NULL;
    ALTER TABLE inventories ALTER COLUMN stock TYPE NUMERIC(18,6);
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS name VARCHAR(255);
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS unit_id UUID;
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS remaining_stock NUMERIC(18,6);

    -- untuk mencari stok masuk terlama yang masih ada sisanya
    CREATE INDEX IF NOT EXISTS inventories_queue_idx
      ON inventories (owner_id, company_id, lower(name), created_at)
      WHERE deleted_at IS NULL AND remaining_stock > 0;

    CREATE TABLE IF NOT EXISTS inventory_items (
      id            UUID PRIMARY KEY,
      inventory_id  UUID NOT NULL,
      product_id    UUID NOT NULL,
      quantity      NUMERIC(18,6) NOT NULL,
      unit_id       UUID NOT NULL,
      owner_id      UUID NOT NULL,
      created_by    VARCHAR(255) NOT NULL,
      updated_by    VARCHAR(255) NOT NULL,
      deleted_by    VARCHAR(255),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at    TIMESTAMPTZ
    );

    CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_inventory_product_unique
      ON inventory_items (inventory_id, product_id)
      WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS inventory_items_product_idx ON inventory_items (product_id);
  `);

  const constraints: [table: string, name: string, definition: string][] = [
    ['inventories', 'inventories_unit_id_fkey', 'FOREIGN KEY (unit_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['inventories', 'inventories_remaining_check', 'CHECK (remaining_stock >= 0 AND remaining_stock <= stock)'],
    [
      'inventories',
      'inventories_kind_check',
      'CHECK (product_id IS NOT NULL OR (name IS NOT NULL AND unit_id IS NOT NULL AND remaining_stock IS NOT NULL))',
    ],
    ['inventory_items', 'inventory_items_inventory_id_fkey', 'FOREIGN KEY (inventory_id) REFERENCES inventories (id) ON DELETE CASCADE'],
    ['inventory_items', 'inventory_items_product_id_fkey', 'FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE'],
    ['inventory_items', 'inventory_items_unit_id_fkey', 'FOREIGN KEY (unit_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['inventory_items', 'inventory_items_quantity_check', 'CHECK (quantity > 0)'],
  ];

  for (const [table, name, definition] of constraints) {
    await sequelize.query(`
      DO $$
      BEGIN
        ALTER TABLE ${table} ADD CONSTRAINT ${name} ${definition};
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
  }
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  // stok masuk tidak punya tempat di skema lama, jadi ikut dibuang
  await sequelize.query(`
    DROP TABLE IF EXISTS inventory_items;

    ALTER TABLE inventories DROP CONSTRAINT IF EXISTS inventories_kind_check;
    ALTER TABLE inventories DROP CONSTRAINT IF EXISTS inventories_remaining_check;
    DROP INDEX IF EXISTS inventories_queue_idx;
    DELETE FROM inventories WHERE product_id IS NULL;
    ALTER TABLE inventories DROP COLUMN IF EXISTS remaining_stock;
    ALTER TABLE inventories DROP COLUMN IF EXISTS unit_id;
    ALTER TABLE inventories DROP COLUMN IF EXISTS name;
    ALTER TABLE inventories ALTER COLUMN stock TYPE INTEGER USING round(stock)::integer;
    ALTER TABLE inventories ALTER COLUMN product_id SET NOT NULL;

    DELETE FROM flex_params WHERE type_param = 'UNIT' AND owner_id IS NULL;
    ALTER TABLE flex_params DROP COLUMN IF EXISTS conversion;
  `);
};
