import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { findDeliveryOrders } from '../delivery-orders/repository';
import type { OrderWithItems } from '../delivery-orders/lock';
import { takeReturnedStock } from '../purchase-returns/stock';
import { remainingBill as remainingPayable } from '../purchase-orders/bill';
import { findPurchaseOrder, lockPurchaseOrder, updatePurchaseOrder } from '../purchase-orders/repository';
import { isTransferToCheck, remainingBill } from '../sales-orders/bill';
import { settleWhenEnough } from '../sales-orders/instalment';
import { findSalesOrders, lockSalesOrder, updateSalesOrder } from '../sales-orders/repository';
import { isOrderComplete, settleUnfulfilled } from '../sales-orders/settlement';
import type ReturnOrder from './model';
import type { ReturnOrderAttributes } from './model';
import { cashOf } from './offset';
import { saveRefundShares, sumUnfulfilled, updateReturnOrder } from './repository';
import { splitRefund } from './validation';

export type Approval = Pick<ReturnOrderAttributes, 'approved_by' | 'updated_by'> & Partial<Pick<ReturnOrderAttributes, 'refund_account' | 'approval_proof_url' | 'approval_recorded_by'>>;

/** Rekening hanya perlu kalau ada uang yang ditransfer ke customer. Dari supplier, uangnya masuk ke rekening usaha sendiri */
export const needsAccount = (row: Pick<ReturnOrder, 'type' | 'resolution' | 'refund_amount' | 'offset_amount'>): boolean => row.type === 'sales' && row.resolution === 'refund' && cashOf(row) > 0;

/** SO atau PO-nya dikunci lebih dulu, sama dengan semua langkah lain di return, supaya tidak saling menunggu */
export const lockReturnSource = async ({ sales_order_id, purchase_order_id }: ReturnOrder, t: Transaction): Promise<void> => {
  if (sales_order_id) await lockSalesOrder(sales_order_id, t);
  else await lockPurchaseOrder(purchase_order_id!, t);
};

type Finish = { at: Date; updated_by: string };

/** Bagian tiap barang dari uang return, untuk laporan penjualan per produk */
export const saveShares = ({ items, refund_amount }: ReturnOrder, t: Transaction): Promise<void> =>
  saveRefundShares(splitRefund(items.map(({ id, quantity, sales_order_item: { price } }) => ({ id, quantity, price: Number(price) })), Number(refund_amount)), t);

/** Tagihan customer berkurang. Tanpa uang yang ditransfer, return-nya langsung selesai */
const cutSalesBill = async (current: ReturnOrder, offset: number, { at, updated_by }: Finish, t: Transaction): Promise<void> => {
  const read = async () => (await findSalesOrders({ id: current.sales_order_id }, t))[0] as OrderWithItems;
  const order = await read();
  if (isTransferToCheck(order)) throw new ConflictError('Ada bukti transfer customer yang belum dicek penjual. Return ini bisa disetujui sesudah itu');
  await updateSalesOrder(order.id, { credit_amount: Number(order.credit_amount) + offset, updated_by }, t);
  const isFinished = cashOf(current) === 0;
  if (isFinished) {
    await saveShares(current, t);
    if (current.kind === 'unfulfilled') {
      const locked = { order, status: order.status, deliveries: await findDeliveryOrders(order.id, t) };
      await settleUnfulfilled(locked, { id: current.id, reason: current.reason, at, finished_by: FINISHED_BY }, { user_id: null, email: updated_by }, t);
    }
  }
  const latest = await read();
  // semua barangnya tidak jadi dikirim: bukan penjualan, dan DP-nya dikembalikan
  const isVoid = isOrderComplete(latest.items, new Map(), await sumUnfulfilled([latest.id], t));
  if (!isVoid && remainingBill(latest) === 0) await settleWhenEnough(latest, { at }, updated_by, t);
};

const cutPayable = async ({ purchase_order_id }: ReturnOrder, offset: number, { at, updated_by }: Finish, t: Transaction): Promise<void> => {
  const order = (await findPurchaseOrder({ id: purchase_order_id }, t))!;
  const isSettled = remainingPayable(order) <= offset;
  await updatePurchaseOrder(
    order.id,
    { credit_amount: Number(order.credit_amount) + offset, ...(isSettled && { paid_at: at, paid_by: FINISHED_BY, paid_amount: order.paid_amount ?? 0 }), updated_by },
    t
  );
};

const FINISHED_BY = 'Dipotong dari tagihan';

/** Kedua pihak sudah setuju: isinya terkunci, barang yang kembali ke supplier keluar dari stok, dan tagihan yang belum dibayar dipotong */
export const makeOfficial = async (current: ReturnOrder, approval: Approval, t: Transaction): Promise<void> => {
  if (current.type === 'purchase') await takeReturnedStock(current, approval.updated_by, t);
  const at = new Date();
  const offset = Number(current.offset_amount);
  const isFinished = offset > 0 && cashOf(current) === 0;
  await updateReturnOrder(
    current.id,
    { ...approval, offset_amount: offset, approved_at: at, ...(isFinished ? { status: 'done', finished_at: at, finished_by: FINISHED_BY } : { status: 'open' }) },
    t
  );
  if (offset === 0) return;
  await (current.type === 'sales' ? cutSalesBill : cutPayable)(current, offset, { at, updated_by: approval.updated_by }, t);
};
