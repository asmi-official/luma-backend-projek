import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';

/**
 * Harga modal per produk satu SO: yang sudah dikirim memakai modal saat DO-nya terbit, sisanya modal sekarang. DO batal
 * dan DO pengganti return tidak ikut, karena bukan barang yang dijual. Modal yang diketik sendiri tetap yang sekarang.
 * Karton dan botol lepas dari produk yang sama adalah dua baris SO dengan satu modal.
 * Barang gratis yang bukan produk paling banyak satu baris per SO (product_id kosong); modalnya baru diketahui saat dikirim.
 */
const ORDER_COSTS = `
  SELECT i.product_id, (p.auto_cost OR p.id IS NULL) AS auto_cost,
    round(SUM(COALESCE(sent.cost, 0) + GREATEST(0, i.quantity - COALESCE(sent.quantity, 0)) * COALESCE(p.cost_price, 0)) / SUM(GREATEST(i.quantity, COALESCE(sent.quantity, 0))), 2) AS cost
  FROM sales_order_items i
  LEFT JOIN products p ON p.id = i.product_id
  LEFT JOIN LATERAL (
    SELECT SUM(di.quantity) AS quantity, SUM(di.quantity * di.unit_cost) AS cost
    FROM delivery_order_items di JOIN delivery_orders d ON d.id = di.delivery_order_id
    WHERE di.sales_order_item_id = i.id AND d.status <> 'cancelled' AND d.return_order_id IS NULL AND di.unit_cost IS NOT NULL
  ) sent ON true
  WHERE i.sales_order_id = :sales_order_id
  GROUP BY i.product_id, p.id`;

export const findOrderCosts = async (sales_order_id: string, t: Transaction): Promise<Map<string | null, number>> => {
  const rows = await sequelize.query<{ product_id: string | null; cost: string }>(ORDER_COSTS, { replacements: { sales_order_id }, type: QueryTypes.SELECT, transaction: t });
  return new Map(rows.map(({ product_id, cost }) => [product_id, Number(cost)]));
};

/** SO sering lunas sebelum barangnya diproduksi, jadi modal di penjualannya disesuaikan setiap ada DO terbit atau batal */
export const syncOrderSaleCosts = async (sales_order_id: string, t: Transaction): Promise<void> => {
  await sequelize.query(
    `UPDATE transaction_items ti SET cost_price = costs.cost
     FROM (${ORDER_COSTS}) costs, transactions tr
     WHERE tr.sales_order_id = :sales_order_id AND tr.status = 'paid' AND ti.transaction_id = tr.id AND ti.product_id IS NOT DISTINCT FROM costs.product_id AND costs.auto_cost`,
    { replacements: { sales_order_id }, type: QueryTypes.UPDATE, transaction: t }
  );
};
