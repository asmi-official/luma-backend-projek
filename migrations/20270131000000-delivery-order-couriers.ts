import type { Migration } from '../src/databases/migrator';

/**
 * DO lewat jasa angkut (Grab, Lalamove, dll.), semuanya diisi sendiri tanpa integrasi. Customer mengunggah foto surat
 * jalannya lewat link, jadi ada status checking sampai penjual mencocokkannya.
 *
 * Nama yang menerbitkan, menyelesaikan, dan membatalkan disalin ke dokumennya, supaya tetap terbaca walau akunnya berubah.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE delivery_orders
      ADD COLUMN IF NOT EXISTS courier VARCHAR(50),
      ADD COLUMN IF NOT EXISTS driver_phone VARCHAR(20),
      ADD COLUMN IF NOT EXISTS vehicle_no VARCHAR(20),
      ADD COLUMN IF NOT EXISTS shipping_paid_by VARCHAR(10) CHECK (shipping_paid_by IN ('company', 'customer')),
      ADD COLUMN IF NOT EXISTS shipping_cost NUMERIC(14, 2) CHECK (shipping_cost > 0),
      ADD COLUMN IF NOT EXISTS receipt_uploaded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS receipt_reject_reason VARCHAR(200),
      ADD COLUMN IF NOT EXISTS original_returned_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS issued_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS received_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(255),
      ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(200);
    UPDATE delivery_orders d SET issued_by = u.full_name FROM users u WHERE u.email = d.created_by AND d.issued_by IS NULL;
    ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_status_check;
    ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_status_check
      CHECK (status IN ('shipping', 'checking', 'received', 'cancelled'));
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    UPDATE delivery_orders SET status = 'shipping' WHERE status = 'checking';
    ALTER TABLE delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_status_check;
    ALTER TABLE delivery_orders ADD CONSTRAINT delivery_orders_status_check CHECK (status IN ('shipping', 'received', 'cancelled'));
    ALTER TABLE delivery_orders
      DROP COLUMN IF EXISTS courier,
      DROP COLUMN IF EXISTS driver_phone,
      DROP COLUMN IF EXISTS vehicle_no,
      DROP COLUMN IF EXISTS shipping_paid_by,
      DROP COLUMN IF EXISTS shipping_cost,
      DROP COLUMN IF EXISTS receipt_uploaded_at,
      DROP COLUMN IF EXISTS receipt_reject_reason,
      DROP COLUMN IF EXISTS original_returned_at,
      DROP COLUMN IF EXISTS issued_by,
      DROP COLUMN IF EXISTS received_by,
      DROP COLUMN IF EXISTS cancelled_by,
      DROP COLUMN IF EXISTS cancel_reason;
  `);
};
