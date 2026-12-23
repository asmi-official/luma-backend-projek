import type { Migration } from '../src/databases/migrator';

/**
 * Menghubungkan inventory dengan produk:
 *   flex_params (UNIT)   — master satuan (kg, gram, liter, ...) + kolom conversion ke satuan dasarnya (header_id)
 *   ingredients          — bahan baku beserta stoknya, mis. beras 100 kg
 *   product_ingredients  — takaran bahan per 1 produk terjual, mis. nasi goreng = 150 gram beras
 *   sales, sale_items    — transaksi kasir; stok dipotong dalam transaksi database yang sama
 *   inventories          — sekarang mencatat mutasi produk ATAU bahan baku, dan boleh pecahan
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

    CREATE TABLE IF NOT EXISTS ingredients (
      id          UUID PRIMARY KEY,
      name        VARCHAR(255) NOT NULL,
      unit_id     UUID NOT NULL,
      stock       NUMERIC(18,6) NOT NULL DEFAULT 0,
      user_id     UUID NOT NULL,
      owner_id    UUID NOT NULL,
      created_by  VARCHAR(255) NOT NULL,
      updated_by  VARCHAR(255) NOT NULL,
      deleted_by  VARCHAR(255),
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at  TIMESTAMPTZ
    );

    CREATE UNIQUE INDEX IF NOT EXISTS ingredients_owner_name_unique
      ON ingredients (owner_id, lower(name))
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS product_ingredients (
      id             UUID PRIMARY KEY,
      product_id     UUID NOT NULL,
      ingredient_id  UUID NOT NULL,
      quantity       NUMERIC(18,6) NOT NULL,
      unit_id        UUID NOT NULL,
      owner_id       UUID NOT NULL,
      created_by     VARCHAR(255) NOT NULL,
      updated_by     VARCHAR(255) NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS product_ingredients_product_ingredient_unique
      ON product_ingredients (product_id, ingredient_id);

    CREATE INDEX IF NOT EXISTS product_ingredients_ingredient_idx
      ON product_ingredients (ingredient_id);

    CREATE TABLE IF NOT EXISTS sales (
      id                UUID PRIMARY KEY,
      sale_number       VARCHAR(100) NOT NULL,
      client_reference  UUID NOT NULL,
      company_id        UUID NOT NULL,
      cashier_name      VARCHAR(255) NOT NULL,
      payment_method    VARCHAR(20) NOT NULL,
      subtotal          NUMERIC(14,2) NOT NULL,
      tax               NUMERIC(14,2) NOT NULL,
      total             NUMERIC(14,2) NOT NULL,
      status            VARCHAR(20) NOT NULL DEFAULT 'paid',
      user_id           UUID NOT NULL,
      owner_id          UUID NOT NULL,
      created_by        VARCHAR(255) NOT NULL,
      updated_by        VARCHAR(255) NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS sales_owner_number_unique ON sales (owner_id, sale_number);
    CREATE UNIQUE INDEX IF NOT EXISTS sales_owner_reference_unique ON sales (owner_id, client_reference);
    CREATE INDEX IF NOT EXISTS sales_owner_created_idx ON sales (owner_id, created_at);

    CREATE TABLE IF NOT EXISTS sale_items (
      id            UUID PRIMARY KEY,
      sale_id       UUID NOT NULL,
      product_id    UUID NOT NULL,
      product_name  VARCHAR(255) NOT NULL,
      quantity      INTEGER NOT NULL,
      unit_price    NUMERIC(14,2) NOT NULL,
      subtotal      NUMERIC(14,2) NOT NULL,
      owner_id      UUID NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS sale_items_sale_idx ON sale_items (sale_id);
    CREATE INDEX IF NOT EXISTS sale_items_owner_product_idx ON sale_items (owner_id, product_id);

    ALTER TABLE inventories ALTER COLUMN product_id DROP NOT NULL;
    ALTER TABLE inventories ALTER COLUMN stock TYPE NUMERIC(18,6);
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS ingredient_id UUID;
    ALTER TABLE inventories ADD COLUMN IF NOT EXISTS sale_id UUID;

    CREATE INDEX IF NOT EXISTS inventories_owner_ingredient_idx ON inventories (owner_id, ingredient_id);
    CREATE INDEX IF NOT EXISTS inventories_sale_idx ON inventories (sale_id);
  `);

  const constraints: [table: string, name: string, definition: string][] = [
    ['ingredients', 'ingredients_unit_id_fkey', 'FOREIGN KEY (unit_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['ingredients', 'ingredients_stock_check', 'CHECK (stock >= 0)'],
    ['product_ingredients', 'product_ingredients_product_id_fkey', 'FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE'],
    ['product_ingredients', 'product_ingredients_ingredient_id_fkey', 'FOREIGN KEY (ingredient_id) REFERENCES ingredients (id) ON DELETE CASCADE'],
    ['product_ingredients', 'product_ingredients_unit_id_fkey', 'FOREIGN KEY (unit_id) REFERENCES flex_params (id) ON DELETE RESTRICT'],
    ['product_ingredients', 'product_ingredients_quantity_check', 'CHECK (quantity > 0)'],
    ['sales', 'sales_company_id_fkey', 'FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT'],
    ['sale_items', 'sale_items_sale_id_fkey', 'FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE'],
    ['sale_items', 'sale_items_product_id_fkey', 'FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT'],
    ['inventories', 'inventories_ingredient_id_fkey', 'FOREIGN KEY (ingredient_id) REFERENCES ingredients (id) ON DELETE RESTRICT'],
    ['inventories', 'inventories_sale_id_fkey', 'FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE RESTRICT'],
    ['inventories', 'inventories_target_check', 'CHECK (num_nonnulls(product_id, ingredient_id) = 1)'],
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

  // mutasi bahan baku tidak punya tempat di skema lama, jadi ikut dibuang.
  // master satuan dibuang belakangan karena ditunjuk ingredients & product_ingredients
  await sequelize.query(`
    ALTER TABLE inventories DROP CONSTRAINT IF EXISTS inventories_target_check;
    DELETE FROM inventories WHERE ingredient_id IS NOT NULL;
    ALTER TABLE inventories DROP COLUMN IF EXISTS sale_id;
    ALTER TABLE inventories DROP COLUMN IF EXISTS ingredient_id;
    ALTER TABLE inventories ALTER COLUMN stock TYPE INTEGER USING round(stock)::integer;
    ALTER TABLE inventories ALTER COLUMN product_id SET NOT NULL;

    DROP TABLE IF EXISTS sale_items;
    DROP TABLE IF EXISTS sales;
    DROP TABLE IF EXISTS product_ingredients;
    DROP TABLE IF EXISTS ingredients;

    DELETE FROM flex_params WHERE type_param = 'UNIT' AND owner_id IS NULL;
    ALTER TABLE flex_params DROP COLUMN IF EXISTS conversion;
  `);
};
