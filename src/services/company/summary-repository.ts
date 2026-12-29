import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../../databases';
import { returnRefunds } from '../return-orders/refund-sql';
import { isSold } from '../transactions/sold-sql';
import { wibDayStart } from '../../utils/time';

/** Tanggal WIB (YYYY-MM-DD), keduanya ikut dihitung */
export type DateRange = { from: string; to: string };

export interface BranchTotals {
  company_id: string;
  sales_total: number;
  transaction_count: number;
  expense_total: number;
  expense_count: number;
}

/** Penjualan Lunas (menurut waktu lunasnya) dikurangi uang return, dan pengeluaran Selesai, satu baris untuk tiap cabang yang diminta */
export const findBranchTotals = async (
  company_ids: string[],
  { from, to }: DateRange,
  t: Transaction
): Promise<BranchTotals[]> => {
  if (company_ids.length === 0) return [];

  // batas created_at dilonggarkan sehari supaya index per cabang terpakai tanpa melewatkan
  // pembayaran yang lunasnya lewat tengah malam
  const rows = await sequelize.query<Record<keyof BranchTotals, string>>(
    `WITH sales AS (
       SELECT company_id, SUM(total) AS total, COUNT(*) AS count FROM transactions
       WHERE company_id IN (:company_ids) AND ${isSold()} AND NOT is_test
         AND created_at >= CAST(:start AS timestamptz) - INTERVAL '1 day'
         AND COALESCE(paid_at, created_at) >= :start
         AND COALESCE(paid_at, created_at) < CAST(:last AS timestamptz) + INTERVAL '1 day'
       GROUP BY company_id
     ), refunds AS (
       SELECT company_id, SUM(refund_amount) AS total
       FROM (${returnRefunds('IN (:company_ids)', ':start', "CAST(:last AS timestamptz) + INTERVAL '1 day'")}) r GROUP BY company_id
     ), expenses AS (
       SELECT company_id, SUM(total_amount) AS total, COUNT(*) AS count FROM purchases
       WHERE company_id IN (:company_ids) AND status = 'Selesai' AND deleted_at IS NULL
         AND purchase_date BETWEEN :from AND :to
       GROUP BY company_id
     )
     SELECT c.id AS company_id,
       COALESCE(s.total, 0) - COALESCE(r.total, 0) AS sales_total, COALESCE(s.count, 0) AS transaction_count,
       COALESCE(e.total, 0) AS expense_total, COALESCE(e.count, 0) AS expense_count
     FROM companies c
       LEFT JOIN sales s ON s.company_id = c.id
       LEFT JOIN refunds r ON r.company_id = c.id
       LEFT JOIN expenses e ON e.company_id = c.id
     WHERE c.id IN (:company_ids)`,
    {
      replacements: { company_ids, from, to, start: wibDayStart(from), last: wibDayStart(to) },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  return rows.map((row) => ({
    company_id: row.company_id,
    sales_total: Number(row.sales_total),
    transaction_count: Number(row.transaction_count),
    expense_total: Number(row.expense_total),
    expense_count: Number(row.expense_count),
  }));
};

export const ACTIVITY_TYPES = ['sale', 'expense', 'stock_in'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export interface BranchActivity {
  type: ActivityType;
  id: string;
  /** Nomor transaksi, nomor pengeluaran, atau nama barang */
  title: string;
  /** Produk yang terjual, nama supplier, atau jumlah stok yang masuk */
  detail: string | null;
  /** Rupiah; null untuk stok masuk */
  amount: number | null;
  user_name: string | null;
  created_at: Date;
}

const ACTIVITY_SOURCES: Record<ActivityType, string> = {
  sale: `SELECT 'sale' AS type, id, transaction_no AS title, total AS amount, user_id, created_at
    FROM transactions WHERE company_id IN (:company_ids) AND ${isSold()} AND NOT is_test`,
  expense: `SELECT 'expense' AS type, id, purchase_number AS title, total_amount AS amount, user_id, created_at
    FROM purchases WHERE company_id IN (:company_ids) AND status = 'Selesai' AND deleted_at IS NULL`,
  stock_in: `SELECT 'stock_in' AS type, id, name AS title, NULL::numeric AS amount, user_id, created_at
    FROM inventories WHERE company_id IN (:company_ids) AND deleted_at IS NULL`,
};
const ACTIVITY_TITLES: Record<ActivityType, string> = { sale: 'transaction_no', expense: 'purchase_number', stock_in: 'name' };

type ActivityQuery = { type?: ActivityType; search?: string; limit: number; offset?: number };

const activitySources = ({ type, search }: ActivityQuery): string[] =>
  (type ? [type] : ACTIVITY_TYPES).map(
    (source) => `${ACTIVITY_SOURCES[source]}${search ? ` AND ${ACTIVITY_TITLES[source]} ILIKE :pattern` : ''}`
  );

const activityReplacements = (company_ids: string[], { search, limit, offset = 0 }: ActivityQuery) => ({
  company_ids, limit, offset, last: offset + limit, pattern: `%${search?.replace(/[\\%_]/g, '\\$&') ?? ''}%`,
});

/** Penjualan, pengeluaran, dan stok masuk terbaru di cabang yang diminta, dalam satu urutan waktu */
export const findBranchActivities = async (company_ids: string[], query: ActivityQuery, t: Transaction): Promise<BranchActivity[]> => {
  // tiap sumber cukup diambil sebanyak yang mungkin tampil, supaya tidak membaca semua riwayat
  const sources = activitySources(query).map((sql) => `(${sql} ORDER BY created_at DESC, id LIMIT :last)`);
  const rows = await sequelize.query<Omit<BranchActivity, 'amount'> & { amount: string | null }>(
    `WITH page AS (
       SELECT * FROM (${sources.join(' UNION ALL ')}) a ORDER BY created_at DESC, id LIMIT :limit OFFSET :offset
     )
     SELECT a.type, a.id, a.title, a.amount, u.full_name AS user_name, a.created_at,
       CASE a.type
         WHEN 'sale' THEN (SELECT string_agg(i.product_name || ' × ' || i.quantity, ', ' ORDER BY i.product_name)
           FROM transaction_items i WHERE i.transaction_id = a.id)
         WHEN 'expense' THEN (SELECT p.supplier_name FROM purchases p WHERE p.id = a.id)
         ELSE (SELECT '+' || trim_scale(s.stock) || ' ' || f.value_param
           FROM inventories s JOIN flex_params f ON f.id = s.unit_id WHERE s.id = a.id)
       END AS detail
     FROM page a LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at DESC, a.id`,
    { replacements: activityReplacements(company_ids, query), type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, amount: row.amount === null ? null : Number(row.amount) }));
};

export const countBranchActivities = async (company_ids: string[], query: ActivityQuery, t: Transaction): Promise<number> => {
  const counts = activitySources(query).map((sql) => `(SELECT COUNT(*) FROM (${sql}) s)`);
  const [row] = await sequelize.query<{ total: string }>(`SELECT ${counts.join(' + ')} AS total`, {
    replacements: activityReplacements(company_ids, query),
    type: QueryTypes.SELECT,
    transaction: t,
  });
  return Number(row!.total);
};
