import type { Migration } from '../src/databases/migrator';

/**
 * Tabel `inventories` — riwayat penyesuaian stok produk per cabang/pusat.
 *
 * FK dibuat manual di sini (bukan lewat sync), karena sync({ alter: true })
 * gagal membuat foreign key di postgres — alasan yang sama seperti
 * products.promo_id, makanya asosiasi sequelize memakai constraints: false.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS inventories (
      id                  UUID PRIMARY KEY,
      company_id          UUID NOT NULL,
      product_id          UUID NOT NULL,
      type_of_adjustment  VARCHAR(20) NOT NULL,
      stock               INTEGER NOT NULL DEFAULT 0,
      reason              VARCHAR(255) NOT NULL,
      notes               TEXT,
      user_id             UUID NOT NULL,
      owner_id            UUID NOT NULL,
      created_by          VARCHAR(255) NOT NULL,
      updated_by          VARCHAR(255) NOT NULL,
      deleted_by          VARCHAR(255),
      created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at          TIMESTAMPTZ
    );

    -- database baru dibentuk sync() dari model terbaru, yang tidak lagi punya kolom penyesuaian stok.
    -- Kolomnya dibutuhkan migration sesudah ini, lalu dihapus di drop-stock-adjustments
    ALTER TABLE inventories
      ADD COLUMN IF NOT EXISTS product_id UUID,
      ADD COLUMN IF NOT EXISTS type_of_adjustment VARCHAR(20),
      ADD COLUMN IF NOT EXISTS reason VARCHAR(255);

    CREATE INDEX IF NOT EXISTS inventories_owner_product_idx
      ON inventories (owner_id, product_id);

    CREATE INDEX IF NOT EXISTS inventories_company_idx
      ON inventories (company_id);

    DO $$
    BEGIN
      ALTER TABLE inventories
        ADD CONSTRAINT inventories_product_id_fkey
        FOREIGN KEY (product_id) REFERENCES products (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    DO $$
    BEGIN
      ALTER TABLE inventories
        ADD CONSTRAINT inventories_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES companies (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`DROP TABLE IF EXISTS inventories;`);
};
