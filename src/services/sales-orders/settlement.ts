import type { Transaction } from 'sequelize';
import { ConflictError, InternalServerError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import type { LockedOrder } from '../delivery-orders/lock';
import { sumQuantities } from '../delivery-orders/repository';
import { notifyDoublePayment, notifyRefund } from '../notifications/events';
import { sumUnfulfilled } from '../return-orders/repository';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesTransaction from '../transactions/model';
import { dueDateFrom } from '../payment-terms/terms';
import { countOrderPayments, findPaidOrderPayment, updateTransaction } from '../transactions/repository';
import type SalesOrder from './model';
import { payableTotal } from './bill';
import { completeOrder, recordInstalment } from './instalment';
import { lockSalesOrder, sumTransfers, updateSalesOrder } from './repository';

type OrderPayment = Pick<SalesTransaction, 'id' | 'sales_order_id' | 'total' | 'company_id' | 'owner_id' | 'is_test' | 'payment_method_id'>;

/** Hasil satu pembayaran Midtrans untuk transaksinya: partial = bagian dari tagihan, uangnya tercatat di SO dan belum penjualan */
type Settlement = { status: 'paid' | 'partial'; status_note: string | null };

const NEEDS_REFUND = 'Kembalikan uangnya ke customer';

/**
 * Uang dari Midtrans masuk ke SO-nya. Pembayaran penuh membuatnya lunas, juga kalau baru saja dibatalkan: uangnya sudah diterima,
 * jadi pesanannya tidak boleh hilang. Selain itu dicatat sebagai DP atau pelunasan.
 */
export const settleSalesOrder = async (payment: OrderPayment, paid_at: Date, updated_by: string, t: Transaction): Promise<Settlement> => {
  const order = await lockSalesOrder(payment.sales_order_id!, t);
  if (!order) throw new InternalServerError('Sales Order dari pembayaran ini tidak ditemukan');
  const isWhole = order.payment_term === 'full' && Number(payment.total) >= payableTotal(order);
  if (order.paid_at || (order.status === 'cancelled' && !isWhole)) {
    await notifyDoublePayment(payment, order, t);
    return { status: 'paid', status_note: `${order.paid_at ? `Pembayaran ganda: ${order.so_no} sudah lunas` : `${order.so_no} sudah dibatalkan`}. ${NEEDS_REFUND}` };
  }
  if (!isWhole) {
    await recordInstalment(order, { amount: Number(payment.total), at: paid_at, transaction: payment, recorded_by: 'Midtrans' }, updated_by, t);
    return { status: 'partial', status_note: null };
  }
  // SO yang sempat batal sudah mengembalikan transfernya
  const excess = order.refunded_at ? 0 : await sumTransfers(order.id, t);
  await completeOrder(order, { paid_at, excess, is_test: payment.is_test }, updated_by, t);
  return { status: 'paid', status_note: null };
};

/**
 * Transaksi SO dibatalkan di Riwayat hanya untuk pembayaran ganda, atau yang SO-nya sudah batal. Uang SO yang masih
 * berlaku dikembalikan lewat Return, supaya barang, persetujuan customer, dan uangnya tercatat di satu tempat.
 */
export const assertRefundableOutsideReturn = async (sales_order_id: string, t: Transaction): Promise<void> => {
  const order = await lockSalesOrder(sales_order_id, t);
  if (order?.status === 'cancelled' || (await countOrderPayments(sales_order_id, t)) > 1) return;
  throw new ConflictError(`Uang ${order?.so_no ?? 'Sales Order'} dikembalikan lewat menu Return, dengan persetujuan customer`);
};

/** Setiap barang SO sudah diterima customer atau uangnya sudah kembali */
export const isOrderComplete = (items: Pick<SalesOrderItem, 'id' | 'quantity'>[], received: Map<string, number>, refunded: Map<string, number>): boolean =>
  items.every(({ id, quantity }) => (received.get(id) ?? 0) + (refunded.get(id) ?? 0) >= quantity);

type FinishedReturn = { id: string; reason: string; at: Date; finished_by: string };
/** user_id kosong kalau yang memutuskannya customer lewat link */
export type Actor = { user_id: string | null; email: string };

/**
 * Sesudah uang barang yang tidak bisa dikirim kembali, atau dipotong dari tagihannya: SO batal beserta transaksinya kalau semua
 * barangnya begitu, atau selesai kalau sisanya sudah diterima. Selain itu sisanya tetap jalan. SO-nya sudah dikunci pemanggil.
 */
export const settleUnfulfilled = async ({ order, status, deliveries }: LockedOrder, { id, reason, at, finished_by }: FinishedReturn, { user_id, email }: Actor, t: Transaction): Promise<void> => {
  const refunded = await sumUnfulfilled([order.id], t, { finished: true });
  if (isOrderComplete(order.items, new Map(), refunded)) {
    const payment = await findPaidOrderPayment(order.id, t);
    if (payment) {
      await updateTransaction(payment.id, { status: 'refunded', status_note: reason, refunded_at: at, refunded_by: user_id, return_order_id: id, updated_by: email }, t);
      if (!payment.is_test) await notifyRefund(Object.assign(payment, { refunder: { full_name: finished_by } }), reason, t);
    }
    await updateSalesOrder(order.id, { status: 'cancelled', cancelled_at: at, reject_reason: reason, updated_by: email }, t);
    return;
  }
  const received = sumQuantities(deliveries, (row) => row.status === 'received');
  if (status === 'paid' && isOrderComplete(order.items, received, refunded)) await finishOrder(order, at, email, t);
};

/** Semua barangnya sudah diterima. Jatuh tempo sisanya baru bisa dihitung sekarang */
export const finishOrder = (order: SalesOrder, sent_at: Date, updated_by: string, t: Transaction) =>
  updateSalesOrder(order.id, { status: 'sent', sent_at, ...(!order.paid_at && { due_date: dueDateFrom(sent_at, order) }), updated_by }, t);
