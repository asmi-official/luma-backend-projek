import type { Transaction } from 'sequelize';
import { ConflictError, InternalServerError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import type { LockedOrder } from '../delivery-orders/lock';
import { sumQuantities } from '../delivery-orders/repository';
import { notifyDoublePayment, notifyRefund, notifySalesOrderPaid } from '../notifications/events';
import { findProductsByIds } from '../products/repository';
import { sumUnfulfilled } from '../return-orders/repository';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesTransaction from '../transactions/model';
import { countOrderPayments, findPaidOrderPayment, updateTransaction } from '../transactions/repository';
import { createTransactionNo, requireSaleSource } from '../transactions/sale';
import type SalesOrder from './model';
import { payableTotal } from './model';
import { lockSalesOrder, sumTransfers, updateSalesOrder } from './repository';

const MAX_CUSTOMER_NAME = 100;

/** Isi transaksi untuk pembayaran penuh satu SO, dengan harga yang disepakati di SO-nya */
export const prepareOrderSale = async (order: SalesOrder & { items?: SalesOrderItem[] }, payment_method_id: string, t: Transaction) => {
  const { items = [], owner_id } = order;
  const costs = new Map((await findProductsByIds(items.map(({ product_id }) => product_id), owner_id, t)).map((product) => [product.id, Number(product.cost_price)]));
  const total = payableTotal(order);
  return {
    data: {
      transaction_no: createTransactionNo(),
      source_id: await requireSaleSource('SALES ORDER', t),
      payment_method_id,
      subtotal: total,
      discount: 0,
      tax_rate: 0,
      tax: 0,
      total,
      company_id: order.company_id,
      owner_id,
      customer_name: order.buyer_name.slice(0, MAX_CUSTOMER_NAME),
      customer_phone: order.contact_phone,
      sales_order_id: order.id,
    },
    items: items.map(({ product_id, product_name, quantity, price }) => ({
      product_id,
      product_name,
      quantity,
      normal_price: Number(price),
      price: Number(price),
      cost_price: costs.get(product_id) ?? 0,
      promo_id: null,
      // yang dipotong saat DO, bukan saat dibayar
      made_to_order: false,
    })),
  };
};

type OrderPayment = Pick<SalesTransaction, 'id' | 'sales_order_id' | 'total' | 'company_id' | 'owner_id' | 'is_test' | 'payment_proof'>;

/** Transfer yang lebih dari tagihannya, atau semua transfernya kalau SO itu akhirnya dilunasi lewat Midtrans */
const findExcess = async ({ sales_order_id, payment_proof, total }: OrderPayment, t: Transaction): Promise<number> =>
  (await sumTransfers(sales_order_id!, t)) - (payment_proof?.provider === 'TRANSFER' ? Number(total) : 0);

/**
 * SO menjadi lunas, juga kalau baru saja dibatalkan: uangnya sudah diterima, jadi pesanannya tidak boleh hilang.
 * Balasannya catatan untuk transaksinya kalau SO itu ternyata sudah lunas dari pembayaran lain.
 */
export const settleSalesOrder = async (payment: OrderPayment, paid_at: Date, updated_by: string, t: Transaction): Promise<string | null> => {
  const order = await lockSalesOrder(payment.sales_order_id!, t);
  if (!order) throw new InternalServerError('Sales Order dari pembayaran ini tidak ditemukan');
  if (order.paid_at) {
    await notifyDoublePayment(payment, order.so_no, t);
    return `Pembayaran ganda: ${order.so_no} sudah lunas. Kembalikan uangnya ke customer`;
  }
  const revived = { cancelled_at: null, reject_reason: null };
  // SO yang sempat batal sudah mengembalikan transfernya
  const excess = order.refunded_at ? 0 : await findExcess(payment, t);
  await updateSalesOrder(order.id, { status: 'paid', paid_at, is_test: payment.is_test, ...(excess > 0 && { refund_due: excess }), ...revived, updated_by }, t);
  await notifySalesOrderPaid(order, t);
  return null;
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

/**
 * Sesudah uang barang yang tidak bisa dikirim kembali: SO batal beserta transaksinya kalau semua barangnya begitu, atau
 * selesai kalau sisanya sudah diterima. Selain itu sisanya tetap jalan. SO-nya sudah dikunci pemanggil.
 */
export const settleUnfulfilled = async ({ order, status, deliveries }: LockedOrder, { id, reason, at, finished_by }: FinishedReturn, { user_id, email }: JwtPayload, t: Transaction): Promise<void> => {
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
  if (status === 'paid' && isOrderComplete(order.items, received, refunded)) await updateSalesOrder(order.id, { status: 'sent', sent_at: at, updated_by: email }, t);
};
