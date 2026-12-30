import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { CREDIT_USED, ON_CREDIT, RECEIVABLE, REMAINING } from '../customer-credits/bill-sql';
import { PAYABLE, REMAINING_PAYABLE } from '../purchase-orders/bill-sql';

/** company_ids null = semua cabang */
export type DebtScope = { owner_id: string; company_ids: string[] | null; phone?: string; search?: string };
type Page = { page: number; limit: number; today: string };

export type DebtRow = {
  id: string;
  doc_no: string;
  /** Customer atau supplier */
  party: string;
  phone: string;
  company_name: string;
  payment_term: string;
  status: string;
  remaining: number;
  /** Kosong selama barangnya belum diterima semua */
  due_date: string | null;
  tempo_days: number | null;
  balance_due: string | null;
  has_proof: boolean;
  last_reminded_on: string | null;
  /** Credit note yang sudah memotong tagihan SO ini, supaya terlihat kenapa sisanya segini. Kosong untuk hutang ke supplier */
  credited: number;
  credit_note_nos: string | null;
};

const likePattern = (search: string) => `%${search.replace(/[\\%_]/g, '\\$&')}%`;
const DUE_DATE = `to_char(o.due_date, 'YYYY-MM-DD')`;

const CREDITED = `FROM credit_notes c WHERE c.sales_order_id = o.id AND c.approved_at IS NOT NULL AND c.bill_amount > 0`;
const RECEIVABLES = `SELECT o.id, o.so_no AS doc_no, o.buyer_name AS party, o.contact_phone AS phone, o.company_id, o.payment_term, o.status, ${REMAINING} AS remaining,
    o.due_date, o.last_reminded_on, o.tempo_days, o.balance_due, (o.transfer_proof_url IS NOT NULL AND o.transfer_reject_reason IS NULL) AS has_proof,
    (SELECT COALESCE(SUM(c.bill_amount), 0) ${CREDITED}) AS credited, (SELECT string_agg(c.note_no, ', ' ORDER BY c.approved_at) ${CREDITED}) AS credit_note_nos
  FROM sales_orders o WHERE o.owner_id = :owner_id AND ${RECEIVABLE}`;
const PAYABLES = `SELECT o.id, o.po_no AS doc_no, o.supplier_name AS party, o.supplier_phone AS phone, o.company_id, o.payment_term, o.status, ${REMAINING_PAYABLE} AS remaining,
    o.due_date, o.last_reminded_on, o.tempo_days, o.balance_due, false AS has_proof, 0 AS credited, NULL AS credit_note_nos
  FROM purchase_orders o WHERE o.owner_id = :owner_id AND ${PAYABLE}`;

const findDebts = async (source: string, { owner_id, company_ids, phone, search }: DebtScope, { page, limit, today }: Page, t: Transaction) => {
  const conditions = [company_ids && 'o.company_id IN (:company_ids)', phone && 'o.phone = :phone', search && '(o.doc_no ILIKE :pattern OR o.party ILIKE :pattern)'].filter(Boolean);
  const replacements = {
    owner_id,
    // karyawan tanpa cabang tidak melihat apa pun
    company_ids: company_ids?.length ? company_ids : [null],
    phone,
    pattern: likePattern(search ?? ''),
    today,
    limit,
    offset: (page - 1) * limit,
  };
  const debts = `WITH debts AS (SELECT * FROM (${source}) o WHERE o.remaining > 0${conditions.map((sql) => ` AND ${sql}`).join('')})`;
  const [summary] = await sequelize.query<{ count: string; total: string; overdue: string }>(
    `${debts} SELECT COUNT(*) AS count, COALESCE(SUM(remaining), 0) AS total, COALESCE(SUM(remaining) FILTER (WHERE due_date < CAST(:today AS date)), 0) AS overdue FROM debts`,
    { replacements, type: QueryTypes.SELECT, transaction: t }
  );
  const rows = await sequelize.query<Omit<DebtRow, 'remaining' | 'credited'> & { remaining: string; credited: string }>(
    `${debts} SELECT o.id, o.doc_no, o.party, o.phone, c.company_name, o.payment_term, o.status, o.remaining, ${DUE_DATE} AS due_date, o.tempo_days, o.balance_due, o.has_proof, to_char(o.last_reminded_on, 'YYYY-MM-DD') AS last_reminded_on, o.credited, o.credit_note_nos
     FROM debts o JOIN companies c ON c.id = o.company_id ORDER BY o.due_date NULLS LAST, o.doc_no LIMIT :limit OFFSET :offset`,
    { replacements, type: QueryTypes.SELECT, transaction: t }
  );
  return {
    rows: rows.map((row): DebtRow => ({ ...row, remaining: Number(row.remaining), credited: Number(row.credited) })),
    count: Number(summary!.count),
    summary: { total: Number(summary!.total), overdue: Number(summary!.overdue) },
  };
};

/** Yang paling lama telat di atas, yang belum punya tanggal paling bawah */
export const findReceivables = (scope: DebtScope, page: Page, t: Transaction) => findDebts(RECEIVABLES, scope, page, t);
export const findPayables = (scope: DebtScope, page: Page, t: Transaction) => findDebts(PAYABLES, scope, page, t);

export type CustomerRow = { phone: string; name: string; credit_limit: number; tempo_days: number | null; used: number };

/** Dari Sales Order, dan yang sudah diberi batas hutang sebelum pesanan pertamanya */
const CUSTOMERS = `SELECT contact_phone AS phone, buyer_name AS name, created_at FROM sales_orders WHERE owner_id = :owner_id
  UNION ALL SELECT phone, customer_name, created_at FROM customer_credits WHERE owner_id = :owner_id`;

/** Dikenali dari nomor WhatsApp-nya, yang terakhir memesan di atas */
export const findCustomers = async (owner_id: string, { search, phone }: { search?: string; phone?: string }, { page, limit }: Omit<Page, 'today'>, t: Transaction) => {
  const conditions = [phone && 'phone = :phone', search && '(name ILIKE :pattern OR phone LIKE :pattern)'].filter(Boolean).map((sql) => ` AND ${sql}`).join('');
  const customers = `WITH customers AS (SELECT DISTINCT ON (phone) * FROM (${CUSTOMERS}) x WHERE true${conditions} ORDER BY phone, created_at DESC)`;
  const replacements = { owner_id, phone, pattern: likePattern(search ?? ''), limit, offset: (page - 1) * limit };
  const [total] = await sequelize.query<{ count: string }>(`${customers} SELECT COUNT(*) AS count FROM customers`, { replacements, type: QueryTypes.SELECT, transaction: t });
  const rows = await sequelize.query<Omit<CustomerRow, 'credit_limit' | 'used'> & Record<'credit_limit' | 'used', string>>(
    `${customers}
     SELECT c.phone, c.name, COALESCE(l.credit_limit, 0) AS credit_limit, l.tempo_days,
       (SELECT COALESCE(SUM(${CREDIT_USED}), 0) FROM sales_orders o WHERE o.owner_id = :owner_id AND o.contact_phone = c.phone AND ${ON_CREDIT}) AS used
     FROM (SELECT * FROM customers ORDER BY created_at DESC, phone LIMIT :limit OFFSET :offset) c
     LEFT JOIN customer_credits l ON l.owner_id = :owner_id AND l.phone = c.phone
     ORDER BY c.created_at DESC, c.phone`,
    { replacements, type: QueryTypes.SELECT, transaction: t }
  );
  return { rows: rows.map((row): CustomerRow => ({ ...row, credit_limit: Number(row.credit_limit), used: Number(row.used) })), count: Number(total!.count) };
};

/** Pertimbangan Owner sebelum memberi hutang */
export const findCustomerHistory = async (owner_id: string, phone: string, today: string, t: Transaction) => {
  const [row] = await sequelize.query<{ paid_orders: string; paid_total: string; late_orders: string; written_off: string }>(
    `SELECT COUNT(*) FILTER (WHERE paid_at IS NOT NULL) AS paid_orders,
       COALESCE(SUM(total - credit_amount) FILTER (WHERE paid_at IS NOT NULL), 0) AS paid_total,
       COUNT(*) FILTER (WHERE due_date IS NOT NULL AND (jsonb_array_length(due_history) > 0
         OR COALESCE((paid_at AT TIME ZONE 'Asia/Jakarta')::date, CAST(:today AS date)) > due_date)) AS late_orders,
       COUNT(*) FILTER (WHERE written_off_at IS NOT NULL) AS written_off
     FROM sales_orders WHERE owner_id = :owner_id AND contact_phone = :phone AND NOT is_test AND status IN ('paid', 'sent')`,
    { replacements: { owner_id, phone, today }, type: QueryTypes.SELECT, transaction: t }
  );
  return { paid_orders: Number(row!.paid_orders), paid_total: Number(row!.paid_total), late_orders: Number(row!.late_orders), written_off: Number(row!.written_off) };
};
