import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import type { JwtPayload } from '../../utils/jwt';
import { resolveCompanyCode } from '../access/service';
import { generateSerialNumber } from '../naming-series/service';
import { bulkCreatePurchaseItems } from '../purchase-items/repository';
import type PurchaseOrder from '../purchase-orders/model';
import { OWNER_ROLE } from '../users/model';
import { createPurchase } from './repository';

type ExpenseLine = { name: string; quantity: number; unit: string; price: number; subtotal: number };
type OrderExpense = {
  purchase_date: string;
  note: string;
  lines: ExpenseLine[];
  /** null hanya untuk pembayaran yang dibatalkan, karena uangnya tidak pernah berpindah */
  proof: { id: string; url: string } | null;
};

/**
 * Uang PO yang keluar, atau yang kembali dari supplier (subtotal negatif). Terpisah dari createPurchaseService karena
 * angkanya sudah dihitung PO dan tidak boleh diisi negatif dari form Pengeluaran. Membalas id-nya.
 */
export const recordOrderExpense = async (order: PurchaseOrder, { purchase_date, note, lines, proof }: OrderExpense, requester: JwtPayload, t: Transaction): Promise<string> => {
  const { id: purchase_order_id, company_id, owner_id, supplier_name } = order;
  const id = randomUUID();
  const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
  const author = { company_id, owner_id, user_id: requester.user_id, created_by: requester.email, updated_by: requester.email };
  await createPurchase(
    {
      id,
      purchase_number: await generateSerialNumber('PURCHASE', owner_id, 'PBL', new Date().getFullYear(), company_code, t),
      purchase_date,
      supplier_name,
      note,
      total_amount: String(lines.reduce((total, { subtotal }) => total + subtotal, 0)),
      status: 'Selesai',
      attachment_id: proof?.id ?? null,
      attachment_url: proof?.url ?? null,
      purchase_order_id,
      ...author,
    },
    t
  );
  await bulkCreatePurchaseItems(
    lines.map(({ name, quantity, unit, price, subtotal }) => ({
      purchase_id: id,
      item_name: name,
      quantity: String(quantity),
      unit,
      unit_price: String(price),
      subtotal: String(subtotal),
      ...author,
    })),
    t
  );
  return id;
};

/** Uang kembali mengurangi Pengeluaran di tanggal diterimanya, supaya laporan yang sudah lewat tidak berubah */
export const recordOrderRefund = (
  order: PurchaseOrder,
  { amount, ...refund }: Omit<OrderExpense, 'lines'> & { amount: number },
  requester: JwtPayload,
  t: Transaction
): Promise<string> => recordOrderExpense(order, { ...refund, lines: [{ name: refund.note, quantity: 1, unit: 'kali', price: -amount, subtotal: -amount }] }, requester, t);
