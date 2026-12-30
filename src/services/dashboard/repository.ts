import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../../databases';
import { RECEIVABLE, REMAINING, TRANSFERRED } from '../customer-credits/bill-sql';
import { deliveredSql } from '../delivery-orders/repository';
import { returnRefundItems, returnRefunds } from '../return-orders/refund-sql';
import { isSold } from '../transactions/sold-sql';
import type { DashboardPeriod } from './period';

type Scope = { company_ids: string[]; period: DashboardPeriod };

// Hanya yang Lunas, menurut waktu lunasnya, sama seperti Detail Cabang dan Analitik Penjualan. Batas created_at
// dilonggarkan sehari supaya index per cabang terpakai tanpa melewatkan pembayaran yang lunasnya lewat tengah malam
const salesBetween = (start: string, end: string) => `
  SELECT id, total, COALESCE(paid_at, created_at) AS sold_at FROM transactions
  WHERE company_id IN (:company_ids) AND ${isSold()} AND NOT is_test
    AND created_at >= CAST(${start} AS timestamptz) - INTERVAL '1 day'
    AND COALESCE(paid_at, created_at) >= ${start} AND COALESCE(paid_at, created_at) < ${end}`;

const COMPANIES = 'IN (:company_ids)';
const CURRENT_SALES = salesBetween(':start', ':end');
const PREVIOUS_SALES = salesBetween(':previous_start', ':previous_end');

/** Penjualan dikurangi uang return; baris return tidak punya id, jadi tidak terhitung sebagai transaksi */
const withRefunds = (sales: string, start: string, end: string) => `
  SELECT id, total, sold_at FROM (${sales}) sold
  UNION ALL
  SELECT NULL, -refund_amount, counted_at FROM (${returnRefunds(COMPANIES, start, end)}) refunds`;
const NET_SALES = withRefunds(CURRENT_SALES, ':start', ':end');

/** Penjualan per produk, dengan baris return yang jumlahnya 0. Barang rusak tidak bisa dijual lagi, jadi labanya berkurang sebesar uangnya */
const productLines = (sales: string, start: string, end: string) => `
  SELECT i.product_id, i.quantity, i.quantity * i.price AS revenue, (i.price - i.cost_price) * i.quantity AS profit, s.sold_at
  FROM (${sales}) s JOIN transaction_items i ON i.transaction_id = s.id
  UNION ALL
  SELECT product_id, 0, -refund_amount, -refund_amount, counted_at FROM (${returnRefundItems(COMPANIES, start, end)}) refunds`;
const CURRENT_LINES = productLines(CURRENT_SALES, ':start', ':end');

const replacementsOf = ({ company_ids, period }: Scope) => ({
  company_ids,
  start: period.start,
  end: period.end,
  previous_start: period.previousStart,
  previous_end: period.previousEnd,
});

type Compared<T> = { current: T; previous: T };

/** `sales` termasuk PPN */
export const findSalesTotals = async (scope: Scope, t: Transaction): Promise<Compared<{ sales: number; transactions: number }>> => {
  const rows = await sequelize.query<{ is_current: boolean; sales: string; transactions: string }>(
    `SELECT is_current, SUM(total) AS sales, COUNT(id) AS transactions FROM (
       SELECT *, true AS is_current FROM (${NET_SALES}) c
       UNION ALL
       SELECT *, false FROM (${withRefunds(PREVIOUS_SALES, ':previous_start', ':previous_end')}) p
     ) s GROUP BY 1`,
    { replacements: replacementsOf(scope), type: QueryTypes.SELECT, transaction: t }
  );
  const totalsOf = (is_current: boolean) => {
    const row = rows.find((item) => item.is_current === is_current);
    return { sales: Number(row?.sales ?? 0), transactions: Number(row?.transactions ?? 0) };
  };
  return { current: totalsOf(true), previous: totalsOf(false) };
};

export interface TimeRow {
  /** Tanggal WIB; null pada baris per jam */
  date: string | null;
  /** 0-23 WIB; null pada baris per tanggal */
  hour: number | null;
  revenue: number;
  /** Jumlah transaksi, atau jumlah terjual bila satu produk */
  count: number;
}

const toTimeRow = (row: Record<'revenue' | 'count', string> & Pick<TimeRow, 'date' | 'hour'>): TimeRow => ({
  ...row,
  revenue: Number(row.revenue),
  count: Number(row.count),
});

const TIME_GROUPS = `GROUP BY GROUPING SETS ((to_char(sold_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD')), (EXTRACT(HOUR FROM sold_at AT TIME ZONE 'Asia/Jakarta')::int))`;
const TIME_COLUMNS = `to_char(sold_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS date, EXTRACT(HOUR FROM sold_at AT TIME ZONE 'Asia/Jakarta')::int AS hour`;

/** Penjualan per tanggal dan per jam dalam satu query; yang kosong tidak punya baris */
export const findSalesByTime = async (scope: Scope, t: Transaction): Promise<TimeRow[]> => {
  const rows = await sequelize.query<Parameters<typeof toTimeRow>[0]>(
    `WITH sales AS (${NET_SALES}) SELECT ${TIME_COLUMNS}, SUM(total) AS revenue, COUNT(id) AS count FROM sales ${TIME_GROUPS}`,
    { replacements: replacementsOf(scope), type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map(toTimeRow);
};

export const findProductSalesByTime = async (scope: Scope, product_id: string, t: Transaction): Promise<TimeRow[]> => {
  const rows = await sequelize.query<Parameters<typeof toTimeRow>[0]>(
    `WITH lines AS (${CURRENT_LINES})
     SELECT ${TIME_COLUMNS}, SUM(revenue) AS revenue, SUM(quantity) AS count FROM lines WHERE product_id = :product_id ${TIME_GROUPS}`,
    { replacements: { ...replacementsOf(scope), product_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map(toTimeRow);
};

export interface ProductSales {
  id: string;
  name: string;
  category: string;
  sell_price: number;
  sold: number;
  previous_sold: number;
  /** Sebelum PPN */
  revenue: number;
  previous_revenue: number;
  /** Urutan pendapatan di antara semua produk yang terjual; tidak berubah oleh pencarian */
  rank: number;
}

const PRODUCT_SALES = `
  lines AS (
    SELECT *, true AS is_current FROM (${CURRENT_LINES}) c
    UNION ALL
    SELECT *, false FROM (${productLines(PREVIOUS_SALES, ':previous_start', ':previous_end')}) p
  ), per_product AS (
    SELECT product_id,
      COALESCE(SUM(quantity) FILTER (WHERE is_current), 0) AS sold,
      COALESCE(SUM(quantity) FILTER (WHERE NOT is_current), 0) AS previous_sold,
      COALESCE(SUM(revenue) FILTER (WHERE is_current), 0) AS revenue,
      COALESCE(SUM(revenue) FILTER (WHERE NOT is_current), 0) AS previous_revenue,
      COALESCE(SUM(profit) FILTER (WHERE is_current), 0) AS profit,
      COALESCE(SUM(profit) FILTER (WHERE NOT is_current), 0) AS previous_profit
    FROM lines GROUP BY 1
  ), ranked AS (
    SELECT p.id, p.name, p.category, p.sell_price, s.sold, s.previous_sold, s.revenue, s.previous_revenue,
      ROW_NUMBER() OVER (ORDER BY s.revenue DESC, s.sold DESC, p.id) AS rank
    FROM per_product s JOIN products p ON p.id = s.product_id
  )`;

type ProductSalesRow = Record<Exclude<keyof ProductSales, 'id' | 'name' | 'category'>, string> & Pick<ProductSales, 'id' | 'name' | 'category'>;

const toProductSales = ({ id, name, category, ...figures }: ProductSalesRow): ProductSales => ({
  id, name, category,
  sell_price: Number(figures.sell_price),
  sold: Number(figures.sold),
  previous_sold: Number(figures.previous_sold),
  revenue: Number(figures.revenue),
  previous_revenue: Number(figures.previous_revenue),
  rank: Number(figures.rank),
});
const PRODUCT_COLUMNS = 'id, name, category, sell_price, sold, previous_sold, revenue, previous_revenue, rank';

/** Kolom yang boleh diurutkan; produk tanpa pembanding selalu di akhir urutan growth */
export const PRODUCT_SORTS = {
  rank: 'rank',
  sold: 'sold',
  revenue: 'revenue',
  growth: '(sold - previous_sold) / NULLIF(previous_sold, 0)::numeric',
} as const;

export interface ProductSalesQuery {
  search?: string;
  category?: string;
  sort: keyof typeof PRODUCT_SORTS;
  order: 'ASC' | 'DESC';
  limit: number;
  offset: number;
}

export const findProductRanking = async (
  scope: Scope,
  { search, category, sort, order, limit, offset }: ProductSalesQuery,
  t: Transaction
): Promise<{ rows: ProductSales[]; count: number; categories: string[] }> => {
  const conditions = [search && 'name ILIKE :pattern', category && 'category = :category'].filter(Boolean).map((sql) => ` AND ${sql}`).join('');
  const [result] = await sequelize.query<{ rows: ProductSalesRow[] | null; count: string; categories: string[] | null }>(
    `WITH ${PRODUCT_SALES}, sold_products AS (SELECT ${PRODUCT_COLUMNS} FROM ranked WHERE sold > 0),
       matches AS (SELECT *, ROW_NUMBER() OVER (ORDER BY ${PRODUCT_SORTS[sort]} ${order} NULLS LAST, rank) AS position FROM sold_products WHERE true${conditions})
     SELECT
       (SELECT json_agg(m ORDER BY position) FROM matches m WHERE position > :offset AND position <= :offset + :limit) AS rows,
       (SELECT COUNT(*) FROM matches) AS count,
       (SELECT json_agg(DISTINCT category) FROM sold_products) AS categories`,
    {
      replacements: { ...replacementsOf(scope), limit, offset, category, pattern: `%${search?.replace(/[\\%_]/g, '\\$&') ?? ''}%` },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  return { rows: (result!.rows ?? []).map(toProductSales), count: Number(result!.count), categories: result!.categories ?? [] };
};

export const findOneProductSales = async (scope: Scope, product_id: string, t: Transaction): Promise<ProductSales | null> => {
  const [row] = await sequelize.query<ProductSalesRow>(
    `WITH ${PRODUCT_SALES} SELECT ${PRODUCT_COLUMNS} FROM ranked WHERE id = :product_id`,
    { replacements: { ...replacementsOf(scope), product_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return row ? toProductSales(row) : null;
};

// di bawah ini naik turunnya terlalu kecil untuk disebut tren
const MIN_COMPARED_SOLD = 5;
const MIN_CHANGE = 0.1;

export interface ProductFigures {
  /** Harga jual dikurangi harga modal, sebelum PPN */
  profit: Compared<number>;
  top: ProductSales[];
  /** Produk yang pendapatannya paling banyak bertambah dan paling banyak berkurang */
  growing: ProductSales | null;
  dropping: ProductSales | null;
}

/** Semua angka dari isi transaksi dalam satu query, karena membaca isi transaksi adalah bagian yang paling berat */
export const findProductFigures = async (scope: Scope, top: number, t: Transaction): Promise<ProductFigures> => {
  const mover = (change: string) =>
    `(SELECT row_to_json(m) FROM (SELECT ${PRODUCT_COLUMNS} FROM ranked
      WHERE previous_sold >= :min_sold AND sold ${change}
      ORDER BY ABS(revenue - previous_revenue) DESC, id LIMIT 1) m)`;
  const [row] = await sequelize.query<{
    profit: string; previous_profit: string; top: ProductSalesRow[] | null; growing: ProductSalesRow | null; dropping: ProductSalesRow | null;
  }>(
    `WITH ${PRODUCT_SALES}
     SELECT
       (SELECT COALESCE(SUM(profit), 0) FROM per_product) AS profit,
       (SELECT COALESCE(SUM(previous_profit), 0) FROM per_product) AS previous_profit,
       (SELECT json_agg(r ORDER BY rank) FROM (SELECT ${PRODUCT_COLUMNS} FROM ranked WHERE sold > 0 ORDER BY rank LIMIT :top) r) AS top,
       ${mover('>= previous_sold * (1 + :min_change)')} AS growing,
       ${mover('<= previous_sold * (1 - :min_change)')} AS dropping`,
    { replacements: { ...replacementsOf(scope), top, min_sold: MIN_COMPARED_SOLD, min_change: MIN_CHANGE }, type: QueryTypes.SELECT, transaction: t }
  );
  const { profit, previous_profit, growing, dropping } = row!;
  return {
    profit: { current: Number(profit), previous: Number(previous_profit) },
    top: (row!.top ?? []).map(toProductSales),
    growing: growing && toProductSales(growing),
    dropping: dropping && toProductSales(dropping),
  };
};

export interface ProductPair {
  product: string;
  other_product: string;
  /** Transaksi yang berisi keduanya, dan yang berisi `product` */
  together: number;
  product_transactions: number;
  /** Harga jual keduanya bila dibeli terpisah */
  normal_price: number;
}

const MIN_PAIR_TRANSACTIONS = 3;

/** Dua produk aktif yang paling sering dibeli bersama dalam satu transaksi */
export const findTopProductPair = async (scope: Scope, t: Transaction): Promise<ProductPair | null> => {
  const [row] = await sequelize.query<Record<keyof ProductPair, string>>(
    `WITH sales AS (${CURRENT_SALES}), items AS (
       SELECT DISTINCT i.transaction_id, i.product_id FROM transaction_items i
         JOIN sales s ON s.id = i.transaction_id
         JOIN products p ON p.id = i.product_id AND p.active AND p.deleted_at IS NULL
     ), pair AS (
       SELECT a.product_id AS a_id, b.product_id AS b_id, COUNT(*) AS together
       FROM items a JOIN items b ON b.transaction_id = a.transaction_id AND b.product_id > a.product_id
       GROUP BY 1, 2 HAVING COUNT(*) >= :min_pair ORDER BY together DESC, a_id, b_id LIMIT 1
     ), counts AS (
       SELECT i.product_id, COUNT(*) AS transactions FROM items i JOIN pair ON i.product_id IN (a_id, b_id) GROUP BY 1
     )
     SELECT p.name AS product, o.name AS other_product, pair.together, c.transactions AS product_transactions,
       p.sell_price + o.sell_price AS normal_price
     FROM pair JOIN counts c ON true
       JOIN products p ON p.id = c.product_id
       JOIN products o ON o.id = CASE WHEN c.product_id = a_id THEN b_id ELSE a_id END
     ORDER BY c.transactions, p.id LIMIT 1`,
    { replacements: { ...replacementsOf(scope), min_pair: MIN_PAIR_TRANSACTIONS }, type: QueryTypes.SELECT, transaction: t }
  );
  if (!row) return null;
  return {
    product: row.product,
    other_product: row.other_product,
    together: Number(row.together),
    product_transactions: Number(row.product_transactions),
    normal_price: Number(row.normal_price),
  };
};

/** Uang yang belum menjadi penjualan: barang yang keluar sebelum lunas (sekarang), dan DP yang hangus di periode ini */
export const findUnpaidFigures = async ({ company_ids, period }: Scope, t: Transaction) => {
  const [row] = await sequelize.query<{ unpaid: string; orders: string; forfeited: string }>(
    `WITH bills AS (
       SELECT ${REMAINING} AS remaining, ${TRANSFERRED} AS transferred, (
         SELECT COALESCE(SUM(${deliveredSql('di')} * i.price), 0) FROM delivery_orders d
         JOIN delivery_order_items di ON di.delivery_order_id = d.id
         JOIN sales_order_items i ON i.id = di.sales_order_item_id
         WHERE d.sales_order_id = o.id AND d.status <> 'cancelled' AND d.return_order_id IS NULL
       ) * o.total / NULLIF(o.total + o.discount_amount, 0) AS shipped
       FROM sales_orders o WHERE o.company_id IN (:company_ids) AND ${RECEIVABLE}
     ), goods AS (SELECT LEAST(remaining, ROUND(shipped) - transferred) AS amount FROM bills)
     SELECT COALESCE(SUM(amount) FILTER (WHERE amount > 0), 0) AS unpaid, COUNT(*) FILTER (WHERE amount > 0) AS orders, (
       SELECT COALESCE(SUM(deposit_forfeited), 0) FROM sales_orders
       WHERE company_id IN (:company_ids) AND NOT is_test AND deposit_forfeited IS NOT NULL
         AND COALESCE(cancelled_at, written_off_at) >= :start AND COALESCE(cancelled_at, written_off_at) < :end
     ) AS forfeited
     FROM goods`,
    { replacements: { company_ids, start: period.start, end: period.end }, type: QueryTypes.SELECT, transaction: t }
  );
  return { unpaid_goods: { amount: Number(row!.unpaid), orders: Number(row!.orders) }, forfeited_deposits: Number(row!.forfeited) };
};
