import type { Migration } from '../src/databases/migrator';

/**
 * Modul Pembelian (Pengeluaran belanja barang):
 *   purchases       — header dokumen: tanggal, cabang, supplier, total, status, bukti
 *   purchase_items  — rincian barang: nama, jumlah, satuan, harga satuan, subtotal
 *
 * FK dibuat manual di sini (bukan lewat sync), karena sync({ alter: true })
 * gagal membuat foreign key di postgres — alasan yang sama seperti
 * products.promo_id, makanya asosiasi sequelize memakai constraints: false.
 */
export const up: Migration = async ({ context }) => {
  const { sequelize } = context;

  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS purchases (
      id               UUID PRIMARY KEY,
      purchase_number  VARCHAR(100) NOT NULL,
      purchase_date    DATE NOT NULL,
      company_id       UUID NOT NULL,
      supplier_name    VARCHAR(255),
      note             TEXT,
      total_amount     NUMERIC(14,2) NOT NULL DEFAULT 0,
      status           VARCHAR(20) NOT NULL DEFAULT 'Draft',
      attachment_id    VARCHAR(255),
      attachment_url   VARCHAR(255),
      user_id          UUID NOT NULL,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      deleted_by       VARCHAR(255),
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at       TIMESTAMPTZ
    );

    -- nomor pembelian unik per owner, hanya untuk dokumen yang belum dihapus
    CREATE UNIQUE INDEX IF NOT EXISTS purchases_owner_number_unique
      ON purchases (owner_id, purchase_number)
      WHERE deleted_at IS NULL;

    CREATE INDEX IF NOT EXISTS purchases_owner_date_idx
      ON purchases (owner_id, purchase_date);

    CREATE INDEX IF NOT EXISTS purchases_company_idx
      ON purchases (company_id);

    CREATE TABLE IF NOT EXISTS purchase_items (
      id           UUID PRIMARY KEY,
      purchase_id  UUID NOT NULL,
      item_name    VARCHAR(255) NOT NULL,
      product_id   UUID,
      quantity     NUMERIC(12,2) NOT NULL DEFAULT 0,
      unit         VARCHAR(50) NOT NULL,
      unit_price   NUMERIC(14,2) NOT NULL DEFAULT 0,
      subtotal     NUMERIC(14,2) NOT NULL DEFAULT 0,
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

    CREATE INDEX IF NOT EXISTS purchase_items_purchase_idx
      ON purchase_items (purchase_id);

    CREATE INDEX IF NOT EXISTS purchase_items_owner_product_idx
      ON purchase_items (owner_id, product_id);

    DO $$
    BEGIN
      ALTER TABLE purchases
        ADD CONSTRAINT purchases_company_id_fkey
        FOREIGN KEY (company_id) REFERENCES companies (id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    -- item ikut terhapus kalau dokumen pembeliannya dihapus permanen
    DO $$
    BEGIN
      ALTER TABLE purchase_items
        ADD CONSTRAINT purchase_items_purchase_id_fkey
        FOREIGN KEY (purchase_id) REFERENCES purchases (id)
        ON UPDATE CASCADE ON DELETE CASCADE;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    -- produk yang dihapus tidak menghilangkan riwayat belanja, hanya kehilangan tautannya
    DO $$
    BEGIN
      ALTER TABLE purchase_items
        ADD CONSTRAINT purchase_items_product_id_fkey
        FOREIGN KEY (product_id) REFERENCES products (id)
        ON UPDATE CASCADE ON DELETE SET NULL;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
  `);
};

export const down: Migration = async ({ context }) => {
  const { sequelize } = context;

  // purchase_items dibuang duluan karena menunjuk ke purchases
  await sequelize.query(`
    DROP TABLE IF EXISTS purchase_items;
    DROP TABLE IF EXISTS purchases;
  `);
};
