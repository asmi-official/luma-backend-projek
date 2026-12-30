import type { Migration } from '../src/databases/migrator';

/**
 * Bonus barang dan potongan harga dari supplier ditulis di PO, lalu dibagikan ke SO atau customer mana pun lewat bonus_shares.
 * purchase_orders.total dan sales_orders.total sudah dikurangi discount_amount.
 *
 * bonus_shares: purchase_order_item_id terisi = barang (quantity), kosong = potongan harga (amount). sales_order_id kosong = disimpan
 * untuk SO customer itu berikutnya. reported_at = masuk ringkasan mingguan yang dikirim ke supplier. SO yang batal mengembalikan jatahnya tanpa menghapus barisnya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);
    ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0);
    ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS is_bonus BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE purchase_order_items DROP CONSTRAINT IF EXISTS purchase_order_items_price_check;
    ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_price_check CHECK (CASE WHEN is_bonus THEN price = 0 ELSE price > 0 END);

    CREATE TABLE IF NOT EXISTS bonus_shares (
      id                     UUID PRIMARY KEY,
      purchase_order_id      UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
      purchase_order_item_id UUID REFERENCES purchase_order_items (id) ON DELETE CASCADE,
      quantity               INTEGER CHECK (quantity > 0),
      amount                 NUMERIC(18, 2) CHECK (amount > 0),
      customer_name          VARCHAR(150) NOT NULL,
      customer_phone         VARCHAR(30) NOT NULL,
      sales_order_id         UUID REFERENCES sales_orders (id) ON DELETE RESTRICT,
      sales_order_item_id    UUID REFERENCES sales_order_items (id) ON DELETE SET NULL,
      shared_by              VARCHAR(255) NOT NULL,
      cancelled_at           TIMESTAMPTZ,
      cancelled_by           VARCHAR(255),
      reported_at            TIMESTAMPTZ,
      owner_id               UUID NOT NULL,
      created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((purchase_order_item_id IS NULL) = (quantity IS NULL)),
      CHECK ((purchase_order_item_id IS NULL) = (amount IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS bonus_shares_purchase_order_idx ON bonus_shares (purchase_order_id);
    CREATE INDEX IF NOT EXISTS bonus_shares_sales_order_idx ON bonus_shares (sales_order_id);
    CREATE INDEX IF NOT EXISTS bonus_shares_waiting_idx ON bonus_shares (owner_id, customer_phone) WHERE sales_order_id IS NULL AND cancelled_at IS NULL;
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DROP TABLE IF EXISTS bonus_shares;
    ALTER TABLE purchase_order_items DROP CONSTRAINT IF EXISTS purchase_order_items_price_check;
    DELETE FROM purchase_order_items WHERE is_bonus;
    ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_price_check CHECK (price > 0);
    ALTER TABLE purchase_order_items DROP COLUMN IF EXISTS is_bonus;
    ALTER TABLE sales_orders DROP COLUMN IF EXISTS discount_amount;
    ALTER TABLE purchase_orders DROP COLUMN IF EXISTS discount_amount;
  `);
};
