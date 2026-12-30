import { buildSchedule, depositOf } from '../payment-terms/terms';
import type PurchaseOrder from './model';
import { sumLines } from './validation';
import { billedLines, receivedLines } from './goods';

const afterDiscount = ({ discount_amount }: PurchaseOrder, subtotal: number): number => Math.max(0, subtotal - Number(discount_amount));

/** Harga barang yang datang. Potongan supplier tetap berlaku penuh walau sisanya tidak dikirim */
export const receivedValue = (order: PurchaseOrder): number => afterDiscount(order, sumLines(receivedLines(order)));

/** Yang harus dibayar ke supplier: harga barangnya, dipotong return yang disepakati sebelum lunas */
export const billedTotal = (order: PurchaseOrder): number => Math.max(0, afterDiscount(order, sumLines(billedLines(order))) - Number(order.credit_amount));

export const remainingBill = (order: PurchaseOrder): number =>
  order.paid_at || order.status === 'cancelled' ? 0 : Math.max(0, billedTotal(order) - (order.paid_amount ?? 0));

/** Yang dibayar berikutnya: DP-nya dulu, lalu semua sisanya */
export const dueNow = (order: PurchaseOrder): number => {
  const remaining = remainingBill(order);
  const deposit = depositOf(order) - (order.paid_amount ?? 0);
  return deposit > 0 ? Math.min(deposit, remaining) : remaining;
};

const activePayments = ({ payments }: PurchaseOrder) => payments.filter(({ state }) => state !== 'cancelled');

/** Yang disepakati, tanpa catatan pembayarannya: siapa pun yang punya link PO bisa membukanya */
export const termSchedule = (order: PurchaseOrder) =>
  buildSchedule(order, billedTotal(order), []).map(({ label, amount, due_date, due_note }) => ({ label, amount, due_date, due_note }));

/** Yang sudah lunas tetap memakai jumlah yang dibayar, walau sesudahnya ada uang yang kembali */
export const summarizeBill = (order: PurchaseOrder) => {
  const payable = order.paid_at ? order.paid_amount! : billedTotal(order);
  return {
    payable,
    paid: order.paid_amount ?? 0,
    remaining: remainingBill(order),
    due_now: dueNow(order),
    schedule: buildSchedule(order, payable, activePayments(order).map(({ amount, created_at }) => ({ amount, at: created_at }))),
  };
};
