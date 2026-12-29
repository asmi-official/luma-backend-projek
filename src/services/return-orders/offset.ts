import type { Transaction } from 'sequelize';
import { remainingBill as remainingPayable } from '../purchase-orders/bill';
import { findPurchaseOrder } from '../purchase-orders/repository';
import { remainingBill } from '../sales-orders/bill';
import { findSalesOrders } from '../sales-orders/repository';
import type ReturnOrder from './model';

type Source = Pick<ReturnOrder, 'sales_order_id' | 'purchase_order_id'>;

const readRemaining = async ({ sales_order_id, purchase_order_id }: Source, t?: Transaction): Promise<number> => {
  if (purchase_order_id) return remainingPayable((await findPurchaseOrder({ id: purchase_order_id }, t))!);
  const [order] = await findSalesOrders({ id: sales_order_id }, t);
  return remainingBill(order!);
};

/** Uang return memotong tagihan yang belum dibayar dulu; hanya selebihnya yang ditransfer */
export const readOffset = async (source: Source, refund_amount: string | number | null, t?: Transaction): Promise<number> =>
  refund_amount === null ? 0 : Math.min(Number(refund_amount), await readRemaining(source, t));

/** Uang yang benar-benar berpindah */
export const cashOf = ({ refund_amount, offset_amount }: Pick<ReturnOrder, 'refund_amount' | 'offset_amount'>): number => Number(refund_amount ?? 0) - Number(offset_amount);

/** Selama belum resmi, potongannya mengikuti tagihan yang sekarang: customer bisa saja baru membayar */
export const refreshOffset = async <T extends ReturnOrder>(row: T, t?: Transaction): Promise<T> => {
  if (row.status === 'proposed' || row.status === 'revising') row.offset_amount = String(await readOffset(row, row.refund_amount, t));
  return row;
};
