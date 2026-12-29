import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { wibDate } from '../../utils/time';
import { isOnCredit } from '../payment-terms/terms';
import type SalesOrder from '../sales-orders/model';
import { findOverdueBills, type OverdueBill } from './repository';

/** Hanya SO yang barangnya keluar sebelum lunas. Yang sudah dibayar penuh tetap dikirim walau customer punya tagihan lain yang telat */
const canBeHeld = ({ status, paid_at, balance_due }: SalesOrder): boolean => ['confirmed', 'paid'].includes(status) && !paid_at && isOnCredit({ balance_due });

/** Tagihan telat yang menahan DO tiap SO */
export const describeHolds = async (orders: SalesOrder[], t: Transaction): Promise<Map<string, Pick<OverdueBill, 'id' | 'so_no' | 'due_date' | 'remaining'>>> => {
  const held = orders.filter((order) => canBeHeld(order) && !order.ship_override_at);
  if (held.length === 0) return new Map();
  // satu daftar selalu milik satu usaha
  const overdue = await findOverdueBills(held[0]!.owner_id, [...new Set(held.map(({ contact_phone }) => contact_phone))], wibDate(new Date()), t);
  return new Map(
    held.flatMap(({ id, contact_phone }) => {
      const bill = overdue.find((row) => row.phone === contact_phone && row.id !== id);
      return bill ? [[id, { id: bill.id, so_no: bill.so_no, due_date: bill.due_date, remaining: bill.remaining }] as const] : [];
    })
  );
};

/** Barang boleh keluar sesudah lunas, atau sesuai syarat DP dan Tempo yang disetujui customer */
export const assertShippable = async (order: SalesOrder, t: Transaction): Promise<void> => {
  if (order.status !== 'paid') throw new ConflictError('DO hanya bisa dibuat untuk Sales Order yang sudah lunas, atau yang DP dan Tempo-nya sudah berjalan, dan belum selesai dikirim');
  if (order.paid_at) return;
  if (!isOnCredit(order)) throw new ConflictError('Sisa pembayarannya harus lunas dulu sebelum barang dikirim');
  const hold = (await describeHolds([order], t)).get(order.id);
  if (hold) throw new ConflictError(`DO ditahan karena ${hold.so_no} milik customer ini sudah lewat jatuh tempo. Tagih dulu, atau minta Owner mengizinkan kirim`);
};
