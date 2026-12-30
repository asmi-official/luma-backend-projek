import type { Transaction } from 'sequelize';
import ReturnOrder from './model';

/** Return yang selesai sebelum SO-nya lunas ikut mengurangi penjualan di hari penjualannya tercatat */
export const countOrderRefunds = async (sales_order_id: string, counted_at: Date, is_test: boolean, t: Transaction): Promise<void> => {
  await ReturnOrder.update({ counted_at, is_test }, { where: { sales_order_id, status: 'done', resolution: 'refund', counted_at: null }, transaction: t });
};
