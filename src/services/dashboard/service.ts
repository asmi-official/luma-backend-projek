import { Transaction } from 'sequelize';
import { assertBranchAccess, branchCondition, resolveOwnerId } from '../access/service';
import { findCompanyIds } from '../company/repository';
import { ACTIVITY_TYPES, countBranchActivities, findBranchActivities, type ActivityType } from '../company/summary-repository';
import { findLowStockProducts } from '../products/repository';
import { invalid, NotFoundError } from '../../utils/app-error';
import { growthPercent } from '../../utils/growth';
import { assertUuid } from '../../utils/quantity';
import { parsePeriod } from './period';
import {
  findOneProductSales,
  findProductMovers,
  findProductRanking,
  findProductSalesByTime,
  findSalesByTime,
  findSalesTotals,
  findTopProductPair,
  PRODUCT_SORTS,
  type ProductSales,
  type SalesTotals,
} from './repository';
import { findQuietHours, hourPoints, seriesPoints, weekdayAverages } from './series';
import type { DashboardQuery, Requester } from './types';

const TOP_PRODUCTS = 5;
const LOW_STOCK_ITEMS = 20;
const ACTIVITY_ITEMS = 5;

/** Cabang dan periode yang diminta, setelah dipastikan boleh dibuka peminta */
export const resolveScope = async (query: DashboardQuery, requester: Requester, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const { company_id } = query;
  if (company_id) await assertBranchAccess(requester, assertUuid(company_id, 'company_id', 'Cabang'), t);
  const branch = company_id ? { id: company_id as string } : await branchCondition(requester, 'id', t);
  const company_ids = await findCompanyIds({ owner_id, ...branch }, t);
  if (company_ids.length === 0) throw new NotFoundError('Cabang tidak ditemukan');
  return { owner_id, company_ids, period: parsePeriod(query, new Date()) };
};

export type DashboardScope = Awaited<ReturnType<typeof resolveScope>>;

const average = ({ sales, transactions }: SalesTotals) => (transactions === 0 ? 0 : Math.round(sales / transactions));

const compareTotals = (current: SalesTotals, previous: SalesTotals) => {
  const figure = (value: number, before: number) => ({ value, growth_percent: growthPercent(value, before) });
  return {
    sales: figure(current.sales, previous.sales),
    profit: figure(current.profit, previous.profit),
    transactions: figure(current.transactions, previous.transactions),
    average_transaction: figure(average(current), average(previous)),
  };
};

const withGrowth = (product: ProductSales) => ({ ...product, growth_percent: growthPercent(product.sold, product.previous_sold) });

/** Semua angka penjualan satu periode; dipakai layar Dashboard dan menjadi bahan insight AI */
export const loadSalesFigures = async (scope: DashboardScope, t: Transaction) => {
  const totals = await findSalesTotals(scope, t);
  const times = await findSalesByTime(scope, t);
  const ranking = await findProductRanking(scope, { sort: 'rank', order: 'ASC', limit: TOP_PRODUCTS, offset: 0 }, t);
  const { growing, dropping } = await findProductMovers(scope, t);
  const hours = hourPoints(times);

  return {
    totals: compareTotals(totals.current, totals.previous),
    series: seriesPoints(times, scope.period),
    hours,
    weekdays: weekdayAverages(times, scope.period),
    top_products: ranking.rows.map(withGrowth),
    growing_product: growing && withGrowth(growing),
    dropping_product: dropping && withGrowth(dropping),
    product_pair: await findTopProductPair(scope, t),
    quiet_hours: findQuietHours(hours),
    low_stock: await findLowStockProducts(scope.company_ids, LOW_STOCK_ITEMS, t),
  };
};

export const getDashboardService = async (query: DashboardQuery, requester: Requester, t: Transaction) => {
  const scope = await resolveScope(query, requester, t);
  const { from, to, unit } = scope.period;
  return {
    period: { from, to, unit },
    ...(await loadSalesFigures(scope, t)),
    activities: await findBranchActivities(scope.company_ids, { limit: ACTIVITY_ITEMS }, t),
  };
};

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

export const getProductRankingService = async (
  query: DashboardQuery & { search?: unknown; category?: unknown; sort?: unknown; order?: unknown },
  { page, limit }: { page: number; limit: number },
  requester: Requester,
  t: Transaction
) => {
  const sort = (query.sort ?? 'rank') as keyof typeof PRODUCT_SORTS;
  if (!Object.keys(PRODUCT_SORTS).includes(sort)) throw invalid('sort', 'Urutan tidak dikenal');
  const scope = await resolveScope(query, requester, t);
  const { rows, count, categories } = await findProductRanking(
    scope,
    { search: text(query.search), category: text(query.category), sort, order: query.order === 'desc' ? 'DESC' : 'ASC', limit, offset: (page - 1) * limit },
    t
  );
  return { rows: rows.map(withGrowth), count, categories };
};

/** Penjualan satu produk sepanjang periode dan per jam */
export const getDashboardProductService = async (id: string, query: DashboardQuery, requester: Requester, t: Transaction) => {
  const scope = await resolveScope(query, requester, t);
  const product = await findOneProductSales(scope, assertUuid(id, 'id', 'Produk'), t);
  if (!product) throw new NotFoundError('Produk ini belum terjual di periode ini');
  const times = await findProductSalesByTime(scope, id, t);
  return { ...withGrowth(product), series: seriesPoints(times, scope.period), hours: hourPoints(times) };
};

export const getDashboardActivitiesService = async (
  query: DashboardQuery & { search?: unknown; type?: unknown },
  { page, limit }: { page: number; limit: number },
  requester: Requester,
  t: Transaction
) => {
  const type = text(query.type) as ActivityType | undefined;
  if (type && !ACTIVITY_TYPES.includes(type)) throw invalid('type', 'Jenis aktivitas tidak dikenal');
  const { company_ids } = await resolveScope(query, requester, t);
  const activityQuery = { type, search: text(query.search), limit, offset: (page - 1) * limit };
  return {
    rows: await findBranchActivities(company_ids, activityQuery, t),
    count: await countBranchActivities(company_ids, activityQuery, t),
  };
};
