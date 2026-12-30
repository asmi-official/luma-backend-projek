import type { Transaction } from 'sequelize';
import { remainingBill } from './bill';
import { findPurchaseOrder, updatePurchaseOrder } from './repository';

type Credit = { amount: number; at: Date; by: string; updated_by: string };

/** Memotong hutang satu PO karena return atau klaim yang sudah disetujui kedua pihak. PO-nya sudah dikunci pemanggil. Yang habis terpotong menjadi lunas */
export const cutPayable = async (purchase_order_id: string, { amount, at, by, updated_by }: Credit, t: Transaction): Promise<void> => {
  const order = (await findPurchaseOrder({ id: purchase_order_id }, t))!;
  const isSettled = remainingBill(order) <= amount;
  await updatePurchaseOrder(
    order.id,
    { credit_amount: Number(order.credit_amount) + amount, ...(isSettled && { paid_at: at, paid_by: by, paid_amount: order.paid_amount ?? 0 }), updated_by },
    t
  );
};
