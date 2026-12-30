import type { Migration } from '../src/databases/migrator';

const SHARED_MENU = `type_param = 'MENU_APP_LUMA' AND owner_id IS NULL AND deleted_at IS NULL`;
const menuId = (name: string) => `(SELECT id FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${name}' ORDER BY created_at LIMIT 1)`;
const NEW_MENUS = [
  // di kelompok yang sama dengan Kategori
  { name: 'Promo & Kesepakatan', header: `(SELECT header_id FROM flex_params WHERE id = ${menuId('Kategori')})`, description: 'Promo dan bonus partai yang disetujui supplier' },
  { name: 'Debit & Credit Note', header: menuId('SUPPLY CHAIN'), description: 'Klaim promo ke supplier sampai lunas' },
];

const addMenu = ({ name, header, description }: (typeof NEW_MENUS)[number]) => `
  INSERT INTO flex_params
    (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
  SELECT gen_random_uuid(), 'MENU_APP_LUMA', '${name}', '${description}', user_id, id, 2, true, 'system', 'system', now(), now()
  FROM flex_params WHERE id = ${header} AND ${menuId(name)} IS NULL;`;

/**
 * Promo dan bonus partai (Sales Order) yang ditanggung supplier atau usaha sendiri, pemakaiannya per SO, dan debit note untuk
 * menagih penggantiannya. Tabel promos tetap untuk penjualan eceran.
 *
 * trade_promos.value: persen, rupiah per satuan, atau (goods) rupiah pengganti per barang gratis. budget: rupiah, atau jumlah barang
 * gratis untuk goods. Sisa limitnya dihitung dari trade_promo_usages yang SO-nya tidak batal, jadi tidak disimpan.
 *
 * sales_order_items.price tetap harga yang dibayar customer sesudah potongan, jadi tagihan, return, dan laporan tidak berubah.
 * normal_price = harga sebelum potongan, kosong kalau barisnya tidak ikut promo. Barang gratis: is_bonus dengan harga 0.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    CREATE TABLE IF NOT EXISTS trade_promos (
      id               UUID PRIMARY KEY,
      promo_no         VARCHAR(100) NOT NULL,
      name             VARCHAR(100) NOT NULL,
      status           VARCHAR(20) NOT NULL CHECK (status IN ('draft', 'waiting_owner', 'proposed', 'revising', 'active', 'stopped', 'cancelled')),
      funded_by        VARCHAR(10) NOT NULL CHECK (funded_by IN ('supplier', 'self')),
      supplier_id      UUID,
      supplier_name    VARCHAR(255),
      supplier_contact VARCHAR(255),
      supplier_phone   VARCHAR(30),
      form             VARCHAR(10) NOT NULL CHECK (form IN ('percent', 'amount', 'goods')),
      value            NUMERIC(14, 2) NOT NULL CHECK (value >= 0),
      products         JSONB NOT NULL,
      min_quantity     INTEGER NOT NULL DEFAULT 1 CHECK (min_quantity > 0),
      buy_quantity     INTEGER CHECK (buy_quantity > 0),
      free_quantity    INTEGER CHECK (free_quantity > 0),
      free_product     JSONB,
      budget           NUMERIC(18, 2) CHECK (budget > 0),
      starts_on        DATE NOT NULL,
      ends_on          DATE NOT NULL,
      claim_until      DATE,
      customers        JSONB,
      history          JSONB NOT NULL DEFAULT '[]',
      approved_at      TIMESTAMPTZ,
      approved_by      VARCHAR(100),
      stopped_at       TIMESTAMPTZ,
      stopped_by       VARCHAR(100),
      stop_reason      VARCHAR(200),
      document_sent_at TIMESTAMPTZ,
      last_reported_on DATE,
      last_reminded_on DATE,
      check_code       UUID NOT NULL,
      company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK (ends_on >= starts_on),
      CHECK ((funded_by = 'supplier') = (supplier_id IS NOT NULL)),
      CHECK ((funded_by = 'supplier') = (claim_until IS NOT NULL)),
      CHECK (claim_until IS NULL OR claim_until >= ends_on),
      CHECK ((form = 'goods') = (buy_quantity IS NOT NULL AND free_quantity IS NOT NULL AND free_product IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS trade_promos_owner_no_unique ON trade_promos (owner_id, promo_no);
    CREATE UNIQUE INDEX IF NOT EXISTS trade_promos_check_code_unique ON trade_promos (check_code);
    CREATE INDEX IF NOT EXISTS trade_promos_company_idx ON trade_promos (company_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS debit_notes (
      id               UUID PRIMARY KEY,
      note_no          VARCHAR(100) NOT NULL,
      status           VARCHAR(20) NOT NULL CHECK (status IN ('proposed', 'revising', 'open', 'paid', 'cancelled')),
      trade_promo_id   UUID NOT NULL REFERENCES trade_promos (id) ON DELETE RESTRICT,
      supplier_id      UUID NOT NULL,
      supplier_name    VARCHAR(255) NOT NULL,
      supplier_contact VARCHAR(255) NOT NULL,
      supplier_phone   VARCHAR(30) NOT NULL,
      amount           NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      quantity         INTEGER CHECK (quantity > 0),
      unit_value       NUMERIC(14, 2) CHECK (unit_value > 0),
      issued_by        VARCHAR(100) NOT NULL,
      history          JSONB NOT NULL DEFAULT '[]',
      approved_at      TIMESTAMPTZ,
      approved_by      VARCHAR(100),
      pay_by           DATE,
      paid_at          TIMESTAMPTZ,
      paid_by          VARCHAR(100),
      cancelled_at     TIMESTAMPTZ,
      cancelled_by     VARCHAR(100),
      cancel_reason    VARCHAR(200),
      document_sent_at TIMESTAMPTZ,
      last_reminded_on DATE,
      check_code       UUID NOT NULL,
      company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
      owner_id         UUID NOT NULL,
      created_by       VARCHAR(255) NOT NULL,
      updated_by       VARCHAR(255) NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((quantity IS NULL) = (unit_value IS NULL)),
      CHECK (status <> 'paid' OR paid_at IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS debit_notes_owner_no_unique ON debit_notes (owner_id, note_no);
    CREATE UNIQUE INDEX IF NOT EXISTS debit_notes_check_code_unique ON debit_notes (check_code);
    CREATE INDEX IF NOT EXISTS debit_notes_company_idx ON debit_notes (company_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS debit_notes_promo_idx ON debit_notes (trade_promo_id);

    -- given = yang diterima customer, covered = bagian yang ditanggung promo (selebihnya ditanggung usaha sendiri)
    CREATE TABLE IF NOT EXISTS trade_promo_usages (
      id               UUID PRIMARY KEY,
      trade_promo_id   UUID NOT NULL REFERENCES trade_promos (id) ON DELETE RESTRICT,
      sales_order_id   UUID NOT NULL REFERENCES sales_orders (id) ON DELETE CASCADE,
      bought_quantity  INTEGER NOT NULL CHECK (bought_quantity > 0),
      given_amount     NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (given_amount >= 0),
      covered_amount   NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (covered_amount BETWEEN 0 AND given_amount),
      given_quantity   INTEGER NOT NULL DEFAULT 0 CHECK (given_quantity >= 0),
      covered_quantity INTEGER NOT NULL DEFAULT 0 CHECK (covered_quantity BETWEEN 0 AND given_quantity),
      debit_note_id    UUID REFERENCES debit_notes (id) ON DELETE RESTRICT,
      claimed_amount   NUMERIC(18, 2),
      claimed_quantity INTEGER,
      owner_id         UUID NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((debit_note_id IS NULL) = (claimed_amount IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS trade_promo_usages_order_unique ON trade_promo_usages (sales_order_id);
    CREATE INDEX IF NOT EXISTS trade_promo_usages_promo_idx ON trade_promo_usages (trade_promo_id);
    CREATE INDEX IF NOT EXISTS trade_promo_usages_note_idx ON trade_promo_usages (debit_note_id);

    CREATE TABLE IF NOT EXISTS debit_note_payments (
      id                UUID PRIMARY KEY,
      debit_note_id     UUID NOT NULL REFERENCES debit_notes (id) ON DELETE CASCADE,
      method            VARCHAR(10) NOT NULL CHECK (method IN ('transfer', 'offset', 'goods')),
      status            VARCHAR(10) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'accepted', 'rejected')),
      amount            NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
      quantity          INTEGER CHECK (quantity > 0),
      purchase_order_id UUID REFERENCES purchase_orders (id) ON DELETE RESTRICT,
      sent_on           DATE NOT NULL,
      proof_url         TEXT,
      sent_by           VARCHAR(100) NOT NULL,
      accepted_amount   NUMERIC(18, 2) CHECK (accepted_amount > 0),
      accepted_quantity INTEGER CHECK (accepted_quantity > 0),
      photo_url         TEXT,
      reject_reason     VARCHAR(200),
      decided_at        TIMESTAMPTZ,
      decided_by        VARCHAR(100),
      owner_id          UUID NOT NULL,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      CHECK ((method = 'offset') = (purchase_order_id IS NOT NULL)),
      CHECK ((method = 'goods') = (quantity IS NOT NULL)),
      CHECK (method = 'goods' OR proof_url IS NOT NULL),
      CHECK ((status = 'accepted') = (accepted_amount IS NOT NULL))
    );
    -- satu bukti dicek dulu sebelum supplier mengirim yang berikutnya
    CREATE UNIQUE INDEX IF NOT EXISTS debit_note_payments_waiting_unique ON debit_note_payments (debit_note_id) WHERE status = 'waiting';
    CREATE INDEX IF NOT EXISTS debit_note_payments_note_idx ON debit_note_payments (debit_note_id);

    ALTER TABLE sales_order_items ADD COLUMN IF NOT EXISTS normal_price NUMERIC, ADD COLUMN IF NOT EXISTS is_bonus BOOLEAN NOT NULL DEFAULT false;
    DROP INDEX IF EXISTS sales_order_items_order_product_unit_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS sales_order_items_order_product_unit_unique ON sales_order_items (sales_order_id, product_id, (pack_unit IS NULL), is_bonus);

    -- return yang isinya hanya barang bonus tidak punya nilai uang
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_refund_amount_check;
    ALTER TABLE return_orders ADD CONSTRAINT return_orders_refund_amount_check CHECK (refund_amount >= 0);

    -- uang pengganti dari supplier tercatat di Pengeluaran, seperti uang kembali dari PO
    ALTER TABLE purchases ADD COLUMN IF NOT EXISTS debit_note_id UUID REFERENCES debit_notes (id) ON DELETE RESTRICT;

    ${NEW_MENUS.map(addMenu).join('')}
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ${NEW_MENUS.map(({ name }) => `
      DELETE FROM role_menu_permissions WHERE flex_param_menu_id = ${menuId(name)};
      DELETE FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${name}';`).join('')}
    ALTER TABLE purchases DROP COLUMN IF EXISTS debit_note_id;
    ALTER TABLE return_orders DROP CONSTRAINT IF EXISTS return_orders_refund_amount_check;
    ALTER TABLE return_orders ADD CONSTRAINT return_orders_refund_amount_check CHECK (refund_amount > 0) NOT VALID;
    DROP TABLE IF EXISTS debit_note_payments, trade_promo_usages, debit_notes, trade_promos;
    DROP INDEX IF EXISTS sales_order_items_order_product_unit_unique;
    ALTER TABLE sales_order_items DROP COLUMN IF EXISTS is_bonus, DROP COLUMN IF EXISTS normal_price;
    -- barang gratis menjadi baris biasa seharga 0, kecuali kalau produknya sudah ada di SO yang sama
    CREATE INDEX IF NOT EXISTS sales_order_items_order_product_unit_idx ON sales_order_items (sales_order_id, product_id, (pack_unit IS NULL));
  `);
};
