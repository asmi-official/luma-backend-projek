import { buildSchedule, depositOf, type Installment, type PaymentTerms } from '../payment-terms/terms';
import type SalesOrder from './model';
import type { SalesOrderAttributes } from './model';

type Total = Pick<SalesOrderAttributes, 'total'>;
type Transfers = Pick<SalesOrder, 'transfers'>;
type BillState = Pick<SalesOrder, 'status' | 'paid_at' | 'written_off_at'>;
export type Bill = Total & Transfers & BillState & PaymentTerms & Pick<SalesOrder, 'credit_amount' | 'due_date'>;

/** Harga pesanannya. Midtrans tidak menerima sen, jadi dibulatkan ke rupiah */
export const payableTotal = ({ total }: Total): number => Math.round(Number(total));

/** Yang harus dibayar sesudah dipotong return */
export const billedTotal = (order: Total & Pick<SalesOrder, 'credit_amount'>): number => Math.max(0, payableTotal(order) - Number(order.credit_amount));

export const transferredAmount = ({ transfers }: Transfers): number => transfers.reduce((sum, { amount }) => sum + Number(amount), 0);

/** Masih ada yang bisa dibayar customer */
export const isOpenBill = ({ status, paid_at, written_off_at }: BillState): boolean => ['confirmed', 'paid', 'sent'].includes(status) && !paid_at && !written_off_at;

export const remainingBill = (order: Bill): number => (isOpenBill(order) ? Math.max(0, billedTotal(order) - transferredAmount(order)) : 0);

/** Yang diminta sekarang: sisa DP-nya dulu, lalu semua sisanya */
export const dueNow = (order: Bill): number => {
  const remaining = remainingBill(order);
  const deposit = depositOf(order) - transferredAmount(order);
  return deposit > 0 ? Math.min(deposit, remaining) : remaining;
};

/** DP dan Tempo punya syarat yang harus disetujui customer dulu; Lunas tidak */
export const needsApproval = ({ status, payment_term, approved_at }: Pick<SalesOrder, 'status' | 'payment_term' | 'approved_at'>): boolean =>
  status === 'confirmed' && payment_term !== 'full' && !approved_at;

/** Bukti transfer yang belum dijawab supplier */
export const isTransferToCheck = (order: BillState & Pick<SalesOrder, 'transfer_proof_url' | 'transfer_reject_reason'>): boolean =>
  isOpenBill(order) && order.transfer_proof_url !== null && order.transfer_reject_reason === null;

export const scheduleOf = (order: Bill): Installment[] => {
  const payable = billedTotal(order);
  const payments = order.transfers.map(({ amount, created_at }) => ({ amount: Number(amount), at: created_at }));
  // yang dibayar penuh lewat Midtrans tidak punya baris transfer
  return buildSchedule(order, payable, payments.length === 0 && order.paid_at ? [{ amount: payable, at: order.paid_at }] : payments);
};

/** Ringkasan tagihan untuk layar penjual dan customer */
export const summarizeBill = (order: Bill) => ({
  payable: billedTotal(order),
  transferred: transferredAmount(order),
  remaining: remainingBill(order),
  due_now: dueNow(order),
  schedule: scheduleOf(order),
});

/** Syarat yang sedang dilihat customer. Ikut dikirim saat menyetujui, supaya yang disetujui bukan syarat yang baru saja diganti */
export const termsKey = (order: PaymentTerms & Total & Pick<SalesOrder, 'deposit_refundable'>): string =>
  [order.payment_term, depositOf(order), order.balance_due ?? '-', order.tempo_days ?? 0, order.deposit_refundable ? 'kembali' : 'hangus', payableTotal(order)].join(':');
