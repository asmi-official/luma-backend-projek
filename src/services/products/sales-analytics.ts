import { Transaction } from 'sequelize';
import { findProductSales, findProductSalesByWeekday, type SalesPeriod } from '../transactions/product-sales';
import { wibDate } from '../../utils/time';
import { getProductByIdService } from './service';

const PERIOD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 30 hari terakhir termasuk hari ini (WIB), dan 30 hari sebelumnya */
const lastDays = (now: Date): SalesPeriod => {
  const end = new Date(`${wibDate(now)}T00:00:00+07:00`).getTime() + DAY_MS;
  const start = end - PERIOD_DAYS * DAY_MS;
  return { previousStart: new Date(start - PERIOD_DAYS * DAY_MS), start: new Date(start), end: new Date(end) };
};

/** Persen perubahan; null bila periode sebelumnya kosong, karena tidak ada yang bisa dibandingkan */
const growthPercent = (current: number, previous: number): number | null =>
  previous === 0 ? null : Math.round(((current - previous) / previous) * 100);

// 30 hari berisi 4 atau 5 kali tiap hari, jadi yang dibandingkan rata-ratanya, bukan jumlahnya
const averagePerWeekday = (soldPerWeekday: number[], start: Date): number[] => {
  const occurrences = Array<number>(7).fill(0);
  for (let day = 0; day < PERIOD_DAYS; day += 1) {
    const date = new Date(`${wibDate(new Date(start.getTime() + day * DAY_MS))}T00:00:00Z`);
    occurrences[(date.getUTCDay() + 6) % 7]! += 1;
  }
  return soldPerWeekday.map((sold, index) => Math.round((sold / occurrences[index]!) * 10) / 10);
};

export const getProductSalesAnalyticsService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const { category, category_id, company_id } = await getProductByIdService(id, requester, t);
  const product = { id, category_id, company_id: company_id! };
  const period = lastDays(new Date());

  const sales = await findProductSales(product, period, t);
  const soldPerWeekday = await findProductSalesByWeekday(product, period, t);

  return {
    days: PERIOD_DAYS,
    sold: sales.sold,
    sold_growth_percent: growthPercent(sales.sold, sales.previous_sold),
    revenue: sales.revenue,
    revenue_growth_percent: growthPercent(sales.revenue, sales.previous_revenue),
    average_per_weekday: averagePerWeekday(soldPerWeekday, period.start),
    category,
    // produk yang belum terjual tidak punya peringkat
    category_rank: sales.sold > 0 ? sales.rank : null,
  };
};
