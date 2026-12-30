import type { Migration } from '../src/databases/migrator';

const SHARED_MENU = `type_param = 'MENU_APP_LUMA' AND owner_id IS NULL AND deleted_at IS NULL`;
const menuId = (name: string) => `(SELECT id FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${name}' ORDER BY created_at LIMIT 1)`;
const OLD_MENU = 'Promo & Kesepakatan';
const MENU = 'Debit & Credit Note';

/**
 * Harga dan biaya yang disepakati dengan supplier, dan debit note untuk salah harga di PO dan biaya yang ditanggung supplier.
 * Promo, kesepakatan, dan debit note ada di satu menu, jadi menu Promo & Kesepakatan dihapus dan hak aksesnya pindah.
 *
 * supplier_agreements.prices: [{ name, unit_id, unit, pack_unit, pack_size, price }] dengan price per satuan stok, sama dengan
 * purchase_order_items. max_amount: paling banyak per PO untuk kind = cost, kosong = ditanggung semua.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS supplier_agreements (
      id               UUID PRIMARY KEY,
      agreement_no     VARCHAR(100) NOT NULL,
      kind             VARCHAR(10) NOT NULL CHECK (kind IN ('price', 'cost')),
      name             VARCHAR(100) NOT NULL,
      status           VARCHAR(20) NOT NULL CHECK (status IN ('draft', 'proposed', 'revising', 'active', 'stopped', 'cancelled')),
      supplier_id      UUID NOT NULL,
      supplier_name    VARCHAR(255) NOT NULL,
      supplier_contact VARCHAR(255) NOT NULL,
      supplier_phone   VARCHAR(30) NOT NULL,
      prices           JSONB,
      max_amount       NUMERIC(18, 2) CHECK (max_amount > 0),
      starts_on        DATE NOT NULL,
      ends_on          DATE NOT NULL,
      proof_url        TEXT,
      history          JSONB NOT NULL DEFAULT '[]',
      approved_at      TIMESTAMPTZ,
      approved_by      VARCHAR(100),
      stopped_at       TIMESTAMPTZ,
      stopped_by       VARCHAR(100),
      stop_reason      VARCHAR(200),
      document_sent_at TIMESTAMPTZ,
      check_code       UUID NOT NULL,
      company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (ends_on >= starts_on),
      CHECK ((kind = 'price') = (prices IS NOT NULL)),
      CHECK (kind = 'cost' OR max_amount IS NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS supplier_agreements_owner_no_unique ON supplier_agreements (owner_id, agreement_no);
    CREATE UNIQUE INDEX IF NOT EXISTS supplier_agreements_check_code_unique ON supplier_agreements (check_code);
    CREATE INDEX IF NOT EXISTS supplier_agreements_company_idx ON supplier_agreements (company_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS supplier_agreements_supplier_idx ON supplier_agreements (supplier_id);

    ALTER TABLE debit_notes
      ADD COLUMN IF NOT EXISTS type VARCHAR(10),
      -- nama biayanya, atau penjelasan salah harga yang belum punya kesepakatan
      ADD COLUMN IF NOT EXISTS description VARCHAR(200),
      ADD COLUMN IF NOT EXISTS proof_url TEXT,
      ADD COLUMN IF NOT EXISTS purchase_order_id UUID REFERENCES purchase_orders (id) ON DELETE RESTRICT,
      ADD COLUMN IF NOT EXISTS supplier_agreement_id UUID REFERENCES supplier_agreements (id) ON DELETE RESTRICT,
      ADD COLUMN IF NOT EXISTS expense_id UUID REFERENCES purchases (id) ON DELETE RESTRICT;
    UPDATE debit_notes n SET type = CASE WHEN p.form = 'goods' THEN 'bonus' ELSE 'promo' END FROM trade_promos p WHERE p.id = n.trade_promo_id AND n.type IS NULL;
    ALTER TABLE debit_notes ALTER COLUMN type SET NOT NULL, ALTER COLUMN trade_promo_id DROP NOT NULL;
    ALTER TABLE debit_notes
      ADD CONSTRAINT debit_notes_type_check CHECK (type IN ('promo', 'bonus', 'price', 'cost')),
      ADD CONSTRAINT debit_notes_promo_check CHECK ((type IN ('promo', 'bonus')) = (trade_promo_id IS NOT NULL)),
      ADD CONSTRAINT debit_notes_order_check CHECK ((type IN ('price', 'cost')) = (purchase_order_id IS NOT NULL)),
      ADD CONSTRAINT debit_notes_expense_check CHECK ((type = 'cost') = (expense_id IS NOT NULL));
    -- satu pengeluaran hanya bisa ditagih sekali
    CREATE UNIQUE INDEX IF NOT EXISTS debit_notes_expense_unique ON debit_notes (expense_id) WHERE status <> 'cancelled';
    CREATE INDEX IF NOT EXISTS debit_notes_order_idx ON debit_notes (purchase_order_id);

    -- salah harga: berapa yang ditagih dari satu barang PO. Harganya per satuan stok
    CREATE TABLE IF NOT EXISTS debit_note_items (
      id                     UUID PRIMARY KEY,
      debit_note_id          UUID NOT NULL REFERENCES debit_notes (id) ON DELETE CASCADE,
      purchase_order_item_id UUID NOT NULL REFERENCES purchase_order_items (id) ON DELETE RESTRICT,
      supplier_agreement_id  UUID REFERENCES supplier_agreements (id) ON DELETE RESTRICT,
      quantity               NUMERIC(14, 2) NOT NULL CHECK (quantity > 0),
      billed_price           NUMERIC NOT NULL,
      agreed_price           NUMERIC NOT NULL CHECK (agreed_price > 0),
      amount                 NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      owner_id               UUID NOT NULL,
      CHECK (agreed_price < billed_price)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS debit_note_items_unique ON debit_note_items (debit_note_id, purchase_order_item_id);
    CREATE INDEX IF NOT EXISTS debit_note_items_order_item_idx ON debit_note_items (purchase_order_item_id);

    UPDATE role_menu_permissions r SET flex_param_menu_id = ${menuId(MENU)}
      WHERE r.flex_param_menu_id = ${menuId(OLD_MENU)}
        AND NOT EXISTS (SELECT 1 FROM role_menu_permissions x WHERE x.flex_param_role_id = r.flex_param_role_id AND x.flex_param_menu_id = ${menuId(MENU)});
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id = ${menuId(OLD_MENU)};
    DELETE FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${OLD_MENU}';
    UPDATE notifications SET menu = '${MENU}' WHERE menu = '${OLD_MENU}';
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', '${OLD_MENU}', 'Promo dan bonus partai yang disetujui supplier', user_id, id, 2, true, 'system', 'system', now(), now()
    FROM flex_params WHERE id = (SELECT header_id FROM flex_params WHERE id = ${menuId('Kategori')}) AND ${menuId(OLD_MENU)} IS NULL;
    DROP TABLE IF EXISTS debit_note_items;
    DELETE FROM purchases WHERE debit_note_id IN (SELECT id FROM debit_notes WHERE type IN ('price', 'cost'));
    DELETE FROM debit_notes WHERE type IN ('price', 'cost');
    ALTER TABLE debit_notes
      DROP COLUMN IF EXISTS type, DROP COLUMN IF EXISTS description, DROP COLUMN IF EXISTS proof_url, DROP COLUMN IF EXISTS purchase_order_id,
      DROP COLUMN IF EXISTS supplier_agreement_id, DROP COLUMN IF EXISTS expense_id;
    ALTER TABLE debit_notes ALTER COLUMN trade_promo_id SET NOT NULL;
    DROP TABLE IF EXISTS supplier_agreements;
  `);
};
