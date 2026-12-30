import type { Transaction } from 'sequelize';
import { remainingBill } from '../sales-orders/bill';
import { settleWhenEnough } from '../sales-orders/instalment';
import type SalesOrder from '../sales-orders/model';
import { findSalesOrders, lockSalesOrder, updateSalesOrder } from '../sales-orders/repository';
import type CreditNote from './model';
import type { CreditNoteAttributes } from './model';

const readOrder = async (id: string, t: Transaction): Promise<SalesOrder> => (await findSalesOrders({ id }, t))[0]!;

/** Bagian yang memotong sisa tagihan, dan sisanya. Dihitung saat customer setuju, karena uangnya bisa masuk sesudah credit note dibuat */
export const splitCredit = (note: Pick<CreditNote, 'amount' | 'excess_use'>, order: SalesOrder) => {
  const bill_amount = Math.min(Number(note.amount), remainingBill(order));
  const excess = Number(note.amount) - bill_amount;
  const use = note.excess_use ?? 'balance';
  return { bill_amount, balance_amount: use === 'balance' ? excess : 0, transfer_amount: use === 'transfer' ? excess : 0 };
};

/**
 * Customer menekan Saya Setuju: sisa tagihan SO-nya turun, sama dengan potongan return, dan selebihnya menjadi saldo atau
 * menunggu ditransfer. SO-nya dikunci pemanggil. Kalau tagihannya jadi 0, SO-nya langsung lunas.
 */
type Applied = Pick<CreditNoteAttributes, 'status'> & ReturnType<typeof splitCredit>;

export const applyCredit = async (note: CreditNote, updated_by: string, t: Transaction): Promise<Applied> => {
  await lockSalesOrder(note.sales_order_id, t);
  const order = await readOrder(note.sales_order_id, t);
  const split = splitCredit(note, order);
  await updateSalesOrder(order.id, { credit_amount: Number(order.credit_amount) + split.bill_amount, note_amount: Number(order.note_amount) + Number(note.amount), updated_by }, t);
  if (split.bill_amount > 0) {
    const latest = await readOrder(order.id, t);
    if (remainingBill(latest) === 0) await settleWhenEnough(latest, { at: new Date() }, updated_by, t);
  }
  const status = split.transfer_amount > 0 ? 'transfer' : split.balance_amount > 0 ? 'balance' : 'done';
  return { status, ...split };
};
