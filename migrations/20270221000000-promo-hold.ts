import type { Migration } from '../src/databases/migrator';

/**
 * Batas waktu jatah promo ditahan untuk SO yang harus lunas dulu dan belum dibayar. Lewat dari itu jatahnya boleh dipakai pembeli lain.
 * Kosong = tidak dibatasi (DP, Tempo, atau uangnya sudah masuk). SO yang sudah menunggu pembayaran mulai dihitung dari sekarang.
 */
export const up: Migration = async ({ context }) => {
  await context.sequelize.query(`
    ALTER TABLE trade_promo_usages ADD COLUMN IF NOT EXISTS held_until TIMESTAMPTZ;
    UPDATE trade_promo_usages u SET held_until = now() + INTERVAL '24 hours' FROM sales_orders o
    WHERE o.id = u.sales_order_id AND o.status = 'confirmed' AND o.payment_term = 'full'
      AND NOT EXISTS (SELECT 1 FROM sales_order_transfers p WHERE p.sales_order_id = o.id);
  `);
};

export const down: Migration = async ({ context }) => {
  await context.sequelize.query('ALTER TABLE trade_promo_usages DROP COLUMN IF EXISTS held_until');
};
