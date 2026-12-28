import type { Migration } from '../src/databases/migrator';

/**
 * Menu Order Customer: pesanan dari menu QR yang masih harus dikirim, dan yang sudah selesai. Pesanan lunas yang sudah
 * ada dianggap sudah dikirim, supaya antreannya mulai kosong.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
    UPDATE transactions SET delivered_at = paid_at WHERE customer_phone IS NOT NULL AND status = 'paid';
    CREATE INDEX IF NOT EXISTS transactions_customer_orders_idx ON transactions (owner_id, paid_at) WHERE customer_phone IS NOT NULL;

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Order Customer', 'Pesanan dari menu QR yang belum dan sudah dikirim ke pelanggan',
           parent.user_id, parent.id, 2, true, 'system', 'system', now(), now()
    FROM (
      SELECT id, user_id FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'TRANSAKSI' AND owner_id IS NULL AND deleted_at IS NULL
      ORDER BY created_at LIMIT 1
    ) parent
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Order Customer' AND owner_id IS NULL AND deleted_at IS NULL
    );
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (
      SELECT id FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Order Customer' AND owner_id IS NULL
    );
    DELETE FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Order Customer' AND owner_id IS NULL;
    DROP INDEX IF EXISTS transactions_customer_orders_idx;
    ALTER TABLE transactions DROP COLUMN IF EXISTS delivered_at;
  `);
};
