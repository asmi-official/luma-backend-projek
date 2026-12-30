import type { Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import type CreditNote from './model';
import { findCreditNotes, lockCreditNotes } from './repository';

/** SO yang ditolak atau batal mengembalikan saldonya */
const isUsed = ({ sales_order }: CreditNote['uses'][number]): boolean => sales_order?.status !== 'cancelled' && sales_order?.status !== 'rejected';

export const usedBalance = (note: Pick<CreditNote, 'uses'>): number => (note.uses ?? []).filter(isUsed).reduce((sum, { amount }) => sum + Number(amount), 0);

/** Saldo yang masih bisa dipakai pesanan customer itu berikutnya */
export const restBalance = (note: Pick<CreditNote, 'status' | 'balance_amount' | 'uses'>): number =>
  note.status === 'balance' ? Math.max(0, Number(note.balance_amount) - usedBalance(note)) : 0;

type Buyer = { owner_id: string; company_id: string; customer_phone: string };

/** Saldo berlaku di cabang yang menerbitkannya, dan dikenali dari nomor WhatsApp customer */
export const findCustomerBalances = async ({ owner_id, company_id, customer_phone }: Buyer, t?: Transaction) =>
  (await findCreditNotes({ owner_id, company_id, customer_phone, status: 'balance' }, t)).filter((note) => restBalance(note) > 0);

export const toBalanceView = (note: CreditNote) => ({ id: note.id, note_no: note.note_no, type: note.type, description: note.description, rest: restBalance(note) });

const parseNoteIds = (value: unknown): string[] => {
  if (value === undefined || value === null || value === '') return [];
  if (!Array.isArray(value) || value.some((id) => !isUuid(id))) throw invalid('credit_note_ids', 'Saldo credit note yang dipilih tidak dikenali');
  return [...new Set(value.map((id: string) => id.toLowerCase()))];
};

/** Saldo yang dicentang di Buat SO atau Terima Pesanan, dikunci supaya dua pesanan tidak memakai saldo yang sama */
export const pickBalances = async (value: unknown, buyer: Buyer, t: Transaction): Promise<CreditNote[]> => {
  const ids = parseNoteIds(value);
  if (ids.length === 0) return [];
  await lockCreditNotes(ids, t);
  const notes = (await findCustomerBalances(buyer, t)).filter(({ id }) => ids.includes(id));
  if (notes.length !== ids.length) throw new ConflictError('Saldo credit note customer ini baru saja berubah. Muat ulang lalu periksa lagi');
  return notes;
};

export type BalanceTake = { credit_note_id: string; amount: number };

/** Promo dan potongan dihitung dulu, lalu saldo memotong sisanya. Saldo yang lebih besar dari tagihan tetap tersimpan sisanya */
export const takeBalance = (total: number, notes: CreditNote[]): { total: number; balance_amount: number; takes: BalanceTake[] } => {
  let left = total;
  const takes = notes.flatMap((note) => {
    const amount = Math.min(left, restBalance(note));
    left -= amount;
    return amount > 0 ? [{ credit_note_id: note.id, amount }] : [];
  });
  return { total: left, balance_amount: total - left, takes };
};
