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
type ExpenseSource = { company_id: string; owner_id: string; supplier_name: string; purchase_order_id?: string; debit_note_id?: string };
type OrderExpense = {
  purchase_date: string;
  note: string;
  lines: ExpenseLine[];
  /** null hanya untuk pembayaran yang dibatalkan, karena uangnya tidak pernah berpindah. id kosong kalau yang mengunggahnya pihak lain */
  proof: { id: string | null; url: string } | null;
};

/**
 * Uang yang keluar ke supplier, atau yang kembali darinya (subtotal negatif). Terpisah dari createPurchaseService karena
 * angkanya sudah dihitung dokumennya dan tidak boleh diisi negatif dari form Pengeluaran. Membalas id-nya.
 */
const recordExpense = async (source: ExpenseSource, { purchase_date, note, lines, proof }: OrderExpense, requester: JwtPayload, t: Transaction): Promise<string> => {
  const { company_id, owner_id, supplier_name, purchase_order_id = null, debit_note_id = null } = source;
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
      debit_note_id,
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

const orderSource = ({ id: purchase_order_id, company_id, owner_id, supplier_name }: PurchaseOrder): ExpenseSource => ({ purchase_order_id, company_id, owner_id, supplier_name });

export const recordOrderExpense = (order: PurchaseOrder, expense: OrderExpense, requester: JwtPayload, t: Transaction): Promise<string> => recordExpense(orderSource(order), expense, requester, t);

type MoneyBack = Omit<OrderExpense, 'lines'> & { amount: number };

const recordMoneyBack = (source: ExpenseSource, { amount, ...refund }: MoneyBack, requester: JwtPayload, t: Transaction): Promise<string> =>
  recordExpense(source, { ...refund, lines: [{ name: refund.note, quantity: 1, unit: 'kali', price: -amount, subtotal: -amount }] }, requester, t);

/** Uang kembali mengurangi Pengeluaran di tanggal diterimanya, supaya laporan yang sudah lewat tidak berubah */
export const recordOrderRefund = (order: PurchaseOrder, refund: MoneyBack, requester: JwtPayload, t: Transaction): Promise<string> => recordMoneyBack(orderSource(order), refund, requester, t);

/** Klaim promo yang diganti supplier dengan uang */
export const recordClaimPayment = (
  { id: debit_note_id, company_id, owner_id, supplier_name }: { id: string } & Omit<ExpenseSource, 'debit_note_id' | 'purchase_order_id'>,
  payment: MoneyBack,
  requester: JwtPayload,
  t: Transaction
): Promise<string> => recordMoneyBack({ debit_note_id, company_id, owner_id, supplier_name }, payment, requester, t);
