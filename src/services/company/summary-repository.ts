import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../../databases';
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

/** Penjualan Lunas (menurut waktu lunasnya) dan pengeluaran Selesai, satu baris untuk tiap cabang yang diminta */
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
       WHERE company_id IN (:company_ids) AND status = 'paid'
         AND created_at >= CAST(:start AS timestamptz) - INTERVAL '1 day'
         AND COALESCE(paid_at, created_at) >= :start
         AND COALESCE(paid_at, created_at) < CAST(:last AS timestamptz) + INTERVAL '1 day'
       GROUP BY company_id
     ), expenses AS (
       SELECT company_id, SUM(total_amount) AS total, COUNT(*) AS count FROM purchases
       WHERE company_id IN (:company_ids) AND status = 'Selesai' AND deleted_at IS NULL
         AND purchase_date BETWEEN :from AND :to
       GROUP BY company_id
     )
     SELECT c.id AS company_id,
       COALESCE(s.total, 0) AS sales_total, COALESCE(s.count, 0) AS transaction_count,
       COALESCE(e.total, 0) AS expense_total, COALESCE(e.count, 0) AS expense_count
     FROM companies c
       LEFT JOIN sales s ON s.company_id = c.id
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

export interface BranchActivity {
  type: 'sale' | 'expense' | 'stock_in';
  id: string;
  /** Nomor transaksi, nomor pengeluaran, atau nama barang */
  title: string;
  /** Rupiah; null untuk stok masuk */
  amount: number | null;
  user_name: string | null;
  created_at: Date;
}

/** Penjualan, pengeluaran, dan stok masuk terbaru di satu cabang, dalam satu urutan waktu */
export const findBranchActivities = async (company_id: string, limit: number, t: Transaction): Promise<BranchActivity[]> => {
  const rows = await sequelize.query<Omit<BranchActivity, 'amount'> & { amount: string | null }>(
    `SELECT a.type, a.id, a.title, a.amount, u.full_name AS user_name, a.created_at
     FROM (
       (SELECT 'sale' AS type, id, transaction_no AS title, total AS amount, user_id, created_at
        FROM transactions WHERE company_id = :company_id AND status = 'paid'
        ORDER BY created_at DESC LIMIT :limit)
       UNION ALL
       (SELECT 'expense', id, purchase_number, total_amount, user_id, created_at
        FROM purchases WHERE company_id = :company_id AND status = 'Selesai' AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT :limit)
       UNION ALL
       (SELECT 'stock_in', id, name, NULL, user_id, created_at
        FROM inventories WHERE company_id = :company_id AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT :limit)
     ) a LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at DESC, a.id LIMIT :limit`,
    { replacements: { company_id, limit }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, amount: row.amount === null ? null : Number(row.amount) }));
};
