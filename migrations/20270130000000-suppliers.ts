import type { Migration } from '../src/databases/migrator';

/**
 * Supplier (pemasok bahan) disimpan di companies bersama cabang, dibedakan oleh company_type. header_id supplier
 * menunjuk ke cabang yang membeli darinya. Semua yang sudah ada adalah pusat atau cabang.
 * contact_name (penanggung jawab), email, dan active baru dipakai supplier.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_type VARCHAR(20) NOT NULL DEFAULT 'branch';
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS email VARCHAR(255);
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS contact_name VARCHAR(150);
    ALTER TABLE companies ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_company_type_check;
    ALTER TABLE companies ADD CONSTRAINT companies_company_type_check CHECK (company_type IN ('branch', 'supplier'));
    CREATE UNIQUE INDEX IF NOT EXISTS companies_supplier_name_unique ON companies (header_id, lower(company_name))
      WHERE company_type = 'supplier' AND deleted_at IS NULL;

    INSERT INTO flex_params
      (id, type_param, value_param, description, user_id, header_id, level, active, created_by, updated_by, created_at, updated_at)
    SELECT gen_random_uuid(), 'MENU_APP_LUMA', 'Supplier', 'Menu data supplier: penanggung jawab, nomor WhatsApp, email, alamat, dan rekening',
           parent.user_id, parent.id, 3, true, 'system', 'system', now(), now()
    FROM (
      SELECT id, user_id FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Data Master' AND owner_id IS NULL AND deleted_at IS NULL
      ORDER BY created_at LIMIT 1
    ) parent
    WHERE NOT EXISTS (
      SELECT 1 FROM flex_params
      WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Supplier' AND owner_id IS NULL AND deleted_at IS NULL
    );
  `);
};

// tanpa company_type supplier akan terbaca sebagai cabang, jadi barisnya ikut dihapus
export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    DELETE FROM role_menu_permissions WHERE flex_param_menu_id IN (
      SELECT id FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Supplier' AND owner_id IS NULL
    );
    DELETE FROM flex_params WHERE type_param = 'MENU_APP_LUMA' AND value_param = 'Supplier' AND owner_id IS NULL;
    DELETE FROM companies WHERE company_type = 'supplier';
    DROP INDEX IF EXISTS companies_supplier_name_unique;
    ALTER TABLE companies DROP COLUMN IF EXISTS active;
    ALTER TABLE companies DROP COLUMN IF EXISTS contact_name;
    ALTER TABLE companies DROP COLUMN IF EXISTS email;
    ALTER TABLE companies DROP COLUMN IF EXISTS company_type;
  `);
};
