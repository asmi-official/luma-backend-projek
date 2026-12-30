import type { Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { rupiah } from '../../utils/pdf';
import { payableTotal, remainingBill } from '../sales-orders/bill';
import type SalesOrder from '../sales-orders/model';
import { lockFullOrder } from '../sales-orders/service';
import type { CreditNoteItem, CreditNoteType, ExcessUse } from './model';
import { sumOrderNotes } from './repository';
import type { CreditNoteInput } from './types';
import { parseAmount, parseCorrections, parseCreditType, parseDescription, parseExcessUse } from './validation';

/** Invoice-nya sudah disetujui customer: Lunas langsung berlaku, DP dan Tempo sesudah syaratnya disetujui */
export const isCreditable = (order: Pick<SalesOrder, 'status' | 'payment_term' | 'approved_at' | 'written_off_at' | 'is_test'>): boolean =>
  ['confirmed', 'paid', 'sent'].includes(order.status) && !order.written_off_at && !order.is_test && (order.payment_term === 'full' || order.approved_at !== null);

const assertCreditable = (order: SalesOrder): void => {
  if (['waiting', 'rejected', 'cancelled'].includes(order.status) || order.is_test) throw new ConflictError('Pesanan ini belum diterima, ditolak, batal, atau pembayaran tes, jadi tidak bisa diberi credit note');
  if (order.written_off_at) throw new ConflictError('Tagihan pesanan ini sudah dihapus, jadi tidak bisa diberi credit note');
  if (!isCreditable(order)) throw new ConflictError('Customer belum menyetujui invoice-nya. Ubah syarat atau isi SO-nya saja');
};

const correctItems = (order: SalesOrder, input: unknown): CreditNoteItem[] =>
  parseCorrections(input).map(({ item_id, price, path }) => {
    const item = order.items.find((row) => row.id === item_id);
    if (!item || item.is_bonus) throw invalid('items', 'Ada barang yang tidak ada di SO ini');
    const billed_price = Number(item.price);
    if (price >= billed_price) throw invalid(path, `Harga ${item.product_name} yang benar harus lebih murah dari ${rupiah(billed_price)}`);
    return { sales_order_item_id: item.id, name: item.product_name, unit: item.unit, quantity: item.quantity, billed_price, correct_price: price, amount: Math.round(item.quantity * (billed_price - price)) };
  });

export type PreparedNote = {
  order: SalesOrder;
  content: { type: CreditNoteType; items: CreditNoteItem[]; amount: number; description: string; excess_use: ExcessUse | null };
  summary: string;
};

const LABELS: Record<CreditNoteType, string> = { price: 'Harga kemahalan', discount: 'Potongan menyusul', cost: 'Biaya yang ditalangi' };
export const typeLabel = (type: CreditNoteType): string => LABELS[type];

/** Isi credit note dari form. SO-nya dikunci, supaya jumlah semua credit note-nya tidak melebihi nilai SO */
export const prepareNote = async (input: CreditNoteInput, type: CreditNoteType | null, note_id: string | null, requester: JwtPayload, t: Transaction): Promise<PreparedNote> => {
  const kind = type ?? parseCreditType(input.type);
  const order = await lockFullOrder(input.sales_order_id as string, requester, t);
  assertCreditable(order);
  const items = kind === 'price' ? correctItems(order, input.items) : [];
  const amount = kind === 'price' ? items.reduce((sum, { amount: cut }) => sum + cut, 0) : parseAmount(input.amount);
  const room = payableTotal(order) - (await sumOrderNotes(order.id, note_id, t));
  if (amount > room) throw invalid(kind === 'price' ? 'items' : 'amount', room > 0 ? `Potongan paling banyak ${rupiah(room)}, nilai SO ini dikurangi credit note lainnya` : 'Credit note untuk SO ini sudah sebesar nilai SO-nya');
  const excess_use = parseExcessUse(input.excess_use);
  if (amount > remainingBill(order) && !excess_use) throw invalid('excess_use', 'Potongannya lebih besar dari sisa tagihan. Pilih simpan jadi saldo atau transfer ke customer');
  return {
    order,
    content: { type: kind, items, amount, description: parseDescription(input.description), excess_use: amount > remainingBill(order) ? excess_use : null },
    summary: `${LABELS[kind]} ${order.so_no}, ${rupiah(amount)}`,
  };
};
