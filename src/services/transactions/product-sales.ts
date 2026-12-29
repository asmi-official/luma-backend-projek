import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../../databases';
import { returnRefundItems } from '../return-orders/refund-sql';
import { isSold } from './sold-sql';

/** Dua periode berurutan yang dibandingkan: [previousStart, previousEnd) dan [start, end) */
export type SalesPeriod = { previousStart: Date; previousEnd: Date; start: Date; end: Date };

export interface ProductSalesRow {
  sold: number;
  previous_sold: number;
  revenue: number;
  previous_revenue: number;
  /** Urutan jumlah terjual di antara produk sekategori di cabang yang sama */
  rank: number;
}

// Hanya yang Lunas, menurut waktu lunasnya. Batas created_at dilonggarkan sehari supaya index per cabang terpakai
// tanpa melewatkan pembayaran yang lunasnya lewat tengah malam
const PAID_SALES = `
  SELECT i.product_id, i.quantity, i.quantity * i.price AS revenue, COALESCE(t.paid_at, t.created_at) AS sold_at
  FROM transactions t JOIN transaction_items i ON i.transaction_id = t.id
  WHERE t.company_id = :company_id AND ${isSold('t.')} AND NOT t.is_test
    AND t.created_at >= CAST(:from AS timestamptz) - INTERVAL '1 day'
    AND COALESCE(t.paid_at, t.created_at) >= :from AND COALESCE(t.paid_at, t.created_at) < :end`;

/** Dengan baris return, yang jumlahnya 0 dan pendapatannya negatif */
const NET_SALES = `${PAID_SALES}
  UNION ALL
  SELECT product_id, 0, -refund_amount, finished_at FROM (${returnRefundItems('= :company_id', ':from', ':end')}) refunds`;

export const findProductSales = async (
  product: { id: string; category_id: string | null; company_id: string },
  period: SalesPeriod,
  t: Transaction
): Promise<ProductSalesRow> => {
  const rows = await sequelize.query<Record<keyof ProductSalesRow, string>>(
    `WITH sales AS (${NET_SALES}), per_product AS (
       SELECT p.id,
         COALESCE(SUM(s.quantity) FILTER (WHERE s.sold_at >= :start), 0) AS sold,
         COALESCE(SUM(s.quantity) FILTER (WHERE s.sold_at < :previous_end), 0) AS previous_sold,
         COALESCE(SUM(s.revenue) FILTER (WHERE s.sold_at >= :start), 0) AS revenue,
         COALESCE(SUM(s.revenue) FILTER (WHERE s.sold_at < :previous_end), 0) AS previous_revenue
       FROM products p LEFT JOIN sales s ON s.product_id = p.id
       WHERE p.company_id = :company_id AND p.category_id IS NOT DISTINCT FROM CAST(:category_id AS uuid) AND p.deleted_at IS NULL
       GROUP BY p.id
     ), ranked AS (
       SELECT *, RANK() OVER (ORDER BY sold DESC) AS rank FROM per_product
     )
     SELECT sold, previous_sold, revenue, previous_revenue, rank FROM ranked WHERE id = :id`,
    {
      replacements: { ...product, from: period.previousStart, previous_end: period.previousEnd, start: period.start, end: period.end },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  const row = rows[0]!;
  return {
    sold: Number(row.sold),
    previous_sold: Number(row.previous_sold),
    revenue: Number(row.revenue),
    previous_revenue: Number(row.previous_revenue),
    rank: Number(row.rank),
  };
};

/** Jumlah terjual per hari dalam seminggu (WIB), Senin di urutan pertama */
export const findProductSalesByWeekday = async (
  product: { id: string; company_id: string },
  period: Pick<SalesPeriod, 'start' | 'end'>,
  t: Transaction
): Promise<number[]> => {
  const rows = await sequelize.query<{ weekday: number; sold: string }>(
    `WITH sales AS (${PAID_SALES} AND i.product_id = :id)
     SELECT EXTRACT(ISODOW FROM sold_at AT TIME ZONE 'Asia/Jakarta')::int AS weekday, SUM(quantity) AS sold
     FROM sales GROUP BY 1`,
    {
      replacements: { id: product.id, company_id: product.company_id, from: period.start, end: period.end },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  const soldByWeekday = new Map(rows.map((row) => [row.weekday, Number(row.sold)]));
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => soldByWeekday.get(weekday) ?? 0);
};
