import type { Migration } from '../src/databases/migrator';

const SHARED_MENU = `type_param = 'MENU_APP_LUMA' AND owner_id IS NULL AND deleted_at IS NULL`;
const menuId = (name: string) => `(SELECT id FROM flex_params WHERE ${SHARED_MENU} AND value_param = '${name}' ORDER BY created_at LIMIT 1)`;

/**
 * Grup menu SUPPLY CHAIN: Sales Order dan Return dari TRANSAKSI, Supplier dari Data Master, dan Purchase Order yang baru.
 * Menu yang diberikan ke role ikut membuka turunannya, jadi role yang punya grup lamanya diberi menu yang pindah satu per
 * satu lebih dulu. Tanpa itu akses karyawan hilang diam-diam.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    WITH RECURSIVE ancestors AS (
      SELECT id AS menu_id, header_id FROM flex_params
      WHERE ${SHARED_MENU} AND value_param IN ('Sales Order', 'Return', 'Supplier')
      UNION
      SELECT a.menu_id, f.header_id FROM ancestors a JOIN flex_params f ON f.id = a.header_id WHERE f.header_id IS NOT NULL
    )
    INSERT INTO role_menu_permissions
      (id, flex_param_menu_id, owner_id, user_id, flex_param_role_id, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), granted.* , 'system', 'system', now(), now()
    FROM (
      SELECT DISTINCT ON (a.menu_id, p.flex_param_role_id) a.menu_id, p.owner_id, p.user_id, p.flex_param_role_id
      FROM ancestors a JOIN role_menu_permissions p ON p.flex_param_menu_id = a.header_id AND p.deleted_at IS NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM role_menu_permissions own
        WHERE own.flex_param_menu_id = a.menu_id AND own.flex_param_role_id = p.flex_param_role_id AND own.deleted_at IS NULL
      )
    ) granted;

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'SUPPLY CHAIN', 'Kelompok menu pesanan partai, pembelian ke supplier, dan return',
           user_id, NULL, 1, true, 'system', 'system', now(), now()
    FROM flex_params WHERE id = ${menuId('TRANSAKSI')} AND ${menuId('SUPPLY CHAIN')} IS NULL;

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Purchase Order', 'Pesan bahan ke supplier sampai barangnya masuk stok',
           user_id, id, 2, true, 'system', 'system', now(), now()
    FROM flex_params WHERE id = ${menuId('SUPPLY CHAIN')} AND ${menuId('Purchase Order')} IS NULL;

    UPDATE flex_params SET header_id = ${menuId('SUPPLY CHAIN')}, level = 2, updated_at = now()
    WHERE ${SHARED_MENU} AND value_param IN ('Sales Order', 'Return', 'Supplier') AND ${menuId('SUPPLY CHAIN')} IS NOT NULL;
  `);
};

// izin yang ditambahkan ke role dibiarkan, karena menunya memang sudah terbuka untuk role itu sebelumnya
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE flex_params SET header_id = ${menuId('TRANSAKSI')}, level = 2, updated_at = now()
    WHERE ${SHARED_MENU} AND value_param IN ('Sales Order', 'Return');
    UPDATE flex_params SET header_id = ${menuId('Data Master')}, level = 3, updated_at = now()
    WHERE ${SHARED_MENU} AND value_param = 'Supplier';
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (${menuId('Purchase Order')}, ${menuId('SUPPLY CHAIN')});
    DELETE FROM flex_params WHERE ${SHARED_MENU} AND value_param IN ('Purchase Order', 'SUPPLY CHAIN');
  `);
};
