import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { RECEIVABLE, REMAINING } from '../customer-credits/bill-sql';
import { PAYABLE, REMAINING_PAYABLE } from '../purchase-orders/bill-sql';
import { returnRefundItems, returnRefunds } from '../return-orders/refund-sql';
import { OUTSTANDING_ITEMS } from '../sales-orders/repository';
import { isSold } from '../transactions/sold-sql';
import type { DashboardPeriod } from './period';

/** Cabang yang dihitung dan tanggal hari ini (WIB, YYYY-MM-DD) */
export type SupplyScope = { company_ids: string[]; today: string };

export const CASH_WINDOWS = ['late', 'week', 'next_week', 'later', 'none'] as const;
export type CashWindowKey = (typeof CASH_WINDOWS)[number];
export type BillWindow = { key: CashWindowKey; count: number; amount: number; oldest_due: string | null };

// "7 hari ke depan" = hari ini sampai 7 hari lagi; tanpa tanggal = barangnya belum diterima semua
const WINDOW_OF = `CASE WHEN due_date IS NULL THEN 'none' WHEN due_date < CAST(:today AS date) THEN 'late'
  WHEN due_date <= CAST(:today AS date) + 7 THEN 'week' WHEN due_date <= CAST(:today AS date) + 14 THEN 'next_week' ELSE 'later' END`;

const RECEIVABLE_BILLS = `SELECT o.due_date, ${REMAINING} AS remaining FROM sales_orders o WHERE o.company_id IN (:company_ids) AND ${RECEIVABLE}`;
const PAYABLE_BILLS = `SELECT o.due_date, ${REMAINING_PAYABLE} AS remaining FROM purchase_orders o WHERE o.company_id IN (:company_ids) AND ${PAYABLE}`;

/** Tagihan yang belum lunas per jatuh tempo, sama dengan daftar di menu Hutang Piutang */
const findBillWindows = async (bills: string, { company_ids, today }: SupplyScope, t: Transaction): Promise<BillWindow[]> => {
  const rows = await sequelize.query<{ key: CashWindowKey; count: string; amount: string; oldest_due: string | null }>(
    `SELECT ${WINDOW_OF} AS key, COUNT(*) AS count, SUM(remaining) AS amount, to_char(MIN(due_date), 'YYYY-MM-DD') AS oldest_due
     FROM (${bills}) b WHERE remaining > 0 GROUP BY 1`,
    { replacements: { company_ids, today }, type: QueryTypes.SELECT, transaction: t }
  );
  return CASH_WINDOWS.map((key) => {
    const row = rows.find((item) => item.key === key);
    return { key, count: Number(row?.count ?? 0), amount: Number(row?.amount ?? 0), oldest_due: row?.oldest_due ?? null };
  });
};

export const findReceivableWindows = (scope: SupplyScope, t: Transaction) => findBillWindows(RECEIVABLE_BILLS, scope, t);
export const findPayableWindows = (scope: SupplyScope, t: Transaction) => findBillWindows(PAYABLE_BILLS, scope, t);

// sama dengan tab "Menunggu Dicek" di menu Sales Order
const HAS_PROOF = `o.status IN ('confirmed', 'paid', 'sent') AND o.paid_at IS NULL AND o.written_off_at IS NULL
  AND o.transfer_proof_url IS NOT NULL AND o.transfer_reject_reason IS NULL`;
const RUNNING = `o.status IN ('waiting', 'confirmed', 'paid')`;

/** SO per tahap, dengan "Dalam Pengiriman" = yang punya DO di jalan, supaya tiap SO dihitung sekali */
export const findOrderStages = async ({ company_ids }: SupplyScope, t: Transaction) => {
  const [row] = await sequelize.query<Record<string, string | null>>(
    `SELECT COUNT(*) FILTER (WHERE o.status = 'waiting') AS waiting, COUNT(*) FILTER (WHERE o.status = 'confirmed') AS confirmed,
       COUNT(*) FILTER (WHERE o.status = 'paid' AND NOT o.shipping) AS paid, COUNT(*) FILTER (WHERE o.status = 'paid' AND o.shipping) AS delivering,
       COUNT(*) FILTER (WHERE o.status = 'sent' AND ${RECEIVABLE}) AS unpaid,
       COUNT(*) FILTER (WHERE ${RUNNING}) AS running, COALESCE(SUM(o.total) FILTER (WHERE ${RUNNING}), 0) AS running_amount,
       COUNT(*) FILTER (WHERE ${HAS_PROOF}) AS checking, to_char(MIN(o.transfer_proof_at AT TIME ZONE 'Asia/Jakarta') FILTER (WHERE ${HAS_PROOF}), 'YYYY-MM-DD') AS oldest_proof,
       to_char(MIN(o.created_at AT TIME ZONE 'Asia/Jakarta') FILTER (WHERE o.status = 'waiting'), 'YYYY-MM-DD') AS oldest_waiting
     FROM (
       SELECT o.*, EXISTS (
         SELECT 1 FROM delivery_orders d WHERE d.sales_order_id = o.id AND d.status IN ('shipping', 'checking') AND d.return_order_id IS NULL
       ) AS shipping
       FROM sales_orders o
       WHERE o.company_id IN (:company_ids) AND NOT o.is_test AND (${RUNNING} OR (o.status = 'sent' AND o.paid_at IS NULL AND o.written_off_at IS NULL))
     ) o`,
    { replacements: { company_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  const count = (key: string) => Number(row?.[key] ?? 0);
  return {
    stages: { waiting: count('waiting'), confirmed: count('confirmed'), paid: count('paid'), delivering: count('delivering'), unpaid: count('unpaid') },
    running: { count: count('running'), amount: Math.round(count('running_amount')) },
    checking: { count: count('checking'), oldest: row?.oldest_proof ?? null },
    waiting: { oldest: row?.oldest_waiting ?? null },
  };
};

/**
 * SO lunas yang barangnya belum bisa dikirim semua: yang belum terkirim di semua SO melebihi stok ditambah yang sedang diproduksi.
 * Yang sudah diproduksi tidak perlu ditindak lagi. Produk `made_to_order` dibuat dari bahan saat DO, jadi tidak ikut.
 */
export const findShortOrders = async ({ company_ids }: SupplyScope, t: Transaction) => {
  const [row] = await sequelize.query<{ orders: string; products: string[] | null }>(
    `WITH open_items AS (SELECT x.* FROM (${OUTSTANDING_ITEMS} WHERE o.company_id IN (:company_ids) AND i.product_id IS NOT NULL) x WHERE x.rest > 0),
     short AS (
       SELECT p.id, p.name FROM open_items x JOIN products p ON p.id = x.product_id AND NOT p.made_to_order
       GROUP BY p.id, p.name, p.stock
       HAVING SUM(x.rest) > p.stock + COALESCE((SELECT SUM(m.quantity) FROM productions m WHERE m.product_id = p.id AND m.status = 'running'), 0)
     )
     SELECT (SELECT COUNT(DISTINCT x.sales_order_id) FROM open_items x JOIN short s ON s.id = x.product_id) AS orders,
       (SELECT array_agg(s.name ORDER BY s.name) FROM short s) AS products`,
    { replacements: { company_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return { count: Number(row?.orders ?? 0), products: row?.products ?? [] };
};

/** DO yang masih di jalan sejak sebelum hari ini, dan foto surat jalan dari customer yang belum dicek */
export const findDeliveryWork = async ({ company_ids, today }: SupplyScope, t: Transaction) => {
  const [row] = await sequelize.query<{ unproven: string; checking: string }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'shipping' AND created_at < CAST(:today AS date) AT TIME ZONE 'Asia/Jakarta') AS unproven,
       COUNT(*) FILTER (WHERE status = 'checking') AS checking
     FROM delivery_orders WHERE company_id IN (:company_ids) AND status IN ('shipping', 'checking')`,
    { replacements: { company_ids, today }, type: QueryTypes.SELECT, transaction: t }
  );
  return { unproven: Number(row?.unproven ?? 0), checking: Number(row?.checking ?? 0) };
};

/** PO yang barangnya belum lengkap; telat = lewat tanggal dibutuhkan */
export const findPurchaseStages = async ({ company_ids, today }: SupplyScope, t: Transaction) => {
  const [row] = await sequelize.query<{ ordered: string; partial: string; late: string; oldest_late: string | null }>(
    `SELECT COUNT(*) FILTER (WHERE status = 'ordered') AS ordered, COUNT(*) FILTER (WHERE status = 'partial') AS partial,
       COUNT(*) FILTER (WHERE needed_date < CAST(:today AS date)) AS late, to_char(MIN(needed_date) FILTER (WHERE needed_date < CAST(:today AS date)), 'YYYY-MM-DD') AS oldest_late
     FROM purchase_orders WHERE company_id IN (:company_ids) AND status IN ('ordered', 'partial')`,
    { replacements: { company_ids, today }, type: QueryTypes.SELECT, transaction: t }
  );
  const ordered = Number(row?.ordered ?? 0);
  const partial = Number(row?.partial ?? 0);
  return { ordered, partial, open: ordered + partial, late: Number(row?.late ?? 0), oldest_late: row?.oldest_late ?? null };
};

/** Debit note yang belum diganti supplier, dan penggantian yang menunggu dicek */
export const findDebitNoteWork = async ({ company_ids }: SupplyScope, t: Transaction) => {
  const [row] = await sequelize.query<{ open: string; checking: string }>(
    `SELECT COUNT(DISTINCT n.id) AS open, COUNT(w.id) AS checking
     FROM debit_notes n LEFT JOIN debit_note_payments w ON w.debit_note_id = n.id AND w.status = 'waiting'
     WHERE n.company_id IN (:company_ids) AND n.status IN ('proposed', 'revising', 'open')`,
    { replacements: { company_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return { open: Number(row?.open ?? 0), checking: Number(row?.checking ?? 0) };
};

export const findRunningProductions = async ({ company_ids }: SupplyScope, t: Transaction): Promise<number> => {
  const [row] = await sequelize.query<{ count: string }>(`SELECT COUNT(*) AS count FROM productions WHERE company_id IN (:company_ids) AND status = 'running'`, {
    replacements: { company_ids },
    type: QueryTypes.SELECT,
    transaction: t,
  });
  return Number(row?.count ?? 0);
};

type PeriodScope = { company_ids: string[]; period: DashboardPeriod };

// Pembayaran SO yang lunas di periode itu; batas created_at dilonggarkan sehari seperti penjualan Dashboard, supaya index terpakai
const orderSales = (start: string, end: string) => `
  SELECT t.id, t.total, t.sales_order_id FROM transactions t
  WHERE t.company_id IN (:company_ids) AND ${isSold('t.')} AND NOT t.is_test AND t.sales_order_id IS NOT NULL
    AND t.created_at >= CAST(${start} AS timestamptz) - INTERVAL '1 day'
    AND COALESCE(t.paid_at, t.created_at) >= ${start} AND COALESCE(t.paid_at, t.created_at) < ${end}`;

const COMPANIES = 'IN (:company_ids)';

/** Penjualan, laba, dan jumlah SO lunas, dikurangi uang return di periodenya; semuanya juga sudah dihitung di tab Penjualan */
export const findOrderSalesTotals = async ({ company_ids, period }: PeriodScope, t: Transaction) => {
  const totalsBetween = (start: string, end: string) => `
    SELECT SUM(total) AS sales, COUNT(DISTINCT sales_order_id) AS orders, (
      SELECT COALESCE(SUM((i.price - i.cost_price) * i.quantity), 0) FROM (${orderSales(start, end)}) s JOIN transaction_items i ON i.transaction_id = s.id
    ) - (SELECT COALESCE(SUM(refund_amount), 0) FROM (${returnRefundItems(COMPANIES, start, end)}) r) AS profit
    FROM (SELECT total, sales_order_id FROM (${orderSales(start, end)}) s UNION ALL SELECT -refund_amount, NULL FROM (${returnRefunds(COMPANIES, start, end)}) r) x`;
  const rows = await sequelize.query<{ is_current: boolean; sales: string | null; orders: string; profit: string }>(
    `SELECT true AS is_current, * FROM (${totalsBetween(':start', ':end')}) c UNION ALL SELECT false, * FROM (${totalsBetween(':previous_start', ':previous_end')}) p`,
    {
      replacements: { company_ids, start: period.start, end: period.end, previous_start: period.previousStart, previous_end: period.previousEnd },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  const of = (is_current: boolean) => {
    const row = rows.find((item) => item.is_current === is_current);
    return { sales: Number(row?.sales ?? 0), profit: Math.round(Number(row?.profit ?? 0)), orders: Number(row?.orders ?? 0) };
  };
  return { current: of(true), previous: of(false) };
};

/** Customer dengan pembayaran SO lunas terbesar di periode itu, dikenali dari nomor WhatsApp-nya */
export const findTopCustomers = async ({ company_ids, period }: PeriodScope, limit: number, t: Transaction) => {
  const rows = await sequelize.query<{ name: string; orders: string; amount: string }>(
    `SELECT (array_agg(o.buyer_name ORDER BY o.created_at DESC))[1] AS name, COUNT(DISTINCT o.id) AS orders, SUM(s.total) AS amount
     FROM (${orderSales(':start', ':end')}) s JOIN sales_orders o ON o.id = s.sales_order_id
     GROUP BY o.contact_phone ORDER BY amount DESC, name LIMIT :limit`,
    { replacements: { company_ids, start: period.start, end: period.end, limit }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ name: row.name, orders: Number(row.orders), amount: Number(row.amount) }));
};
