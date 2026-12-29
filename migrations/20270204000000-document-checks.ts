import type { Migration } from '../src/databases/migrator';

/**
 * check_code dicetak sebagai QR di invoice dan surat jalan. Sengaja berbeda dari id-nya: id membuka link customer dengan
 * tombol bayar dan unggah, sedangkan QR bisa dipindai siapa pun yang memegang kertasnya.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE sales_orders
      ADD COLUMN IF NOT EXISTS check_code UUID NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS confirmed_by VARCHAR(255);
    ALTER TABLE delivery_orders
      ADD COLUMN IF NOT EXISTS check_code UUID NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS note_sent_at TIMESTAMPTZ;
    CREATE UNIQUE INDEX IF NOT EXISTS sales_orders_check_code_unique ON sales_orders (check_code);
    CREATE UNIQUE INDEX IF NOT EXISTS delivery_orders_check_code_unique ON delivery_orders (check_code);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE sales_orders DROP COLUMN IF EXISTS check_code, DROP COLUMN IF EXISTS confirmed_by;
    ALTER TABLE delivery_orders DROP COLUMN IF EXISTS check_code, DROP COLUMN IF EXISTS note_sent_at;
  `);
};
