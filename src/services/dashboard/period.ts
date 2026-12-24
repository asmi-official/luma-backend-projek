import { invalid } from '../../utils/app-error';
import { wibDate, wibDayStart } from '../../utils/time';
import type { DashboardQuery } from './types';

export type BucketUnit = 'hour' | 'day' | 'week' | 'month';

export interface DashboardPeriod {
  /** Tanggal WIB, keduanya ikut dihitung */
  from: string;
  to: string;
  unit: BucketUnit;
  start: Date;
  end: Date;
  /** Periode pembanding: [previousStart, previousEnd) */
  previousStart: Date;
  previousEnd: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CUSTOM_DAYS = 366;

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

/** 31 Mei dikurangi 3 bulan = 28 Februari, bukan 3 Maret */
const addMonths = (date: string, months: number): string => {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10);
};

export const countDays = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;

const parseDate = (value: unknown, field: string): string => {
  const isDate = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
  // Date.parse menerima 2026-02-31 di sebagian mesin, jadi hasilnya dicocokkan lagi
  if (!isDate || addDays(value, 0) !== value) throw invalid(field, 'Tanggal harus berformat YYYY-MM-DD');
  return value;
};

const customRange = (query: DashboardQuery, today: string) => {
  const from = parseDate(query.start_date, 'start_date');
  const to = parseDate(query.end_date, 'end_date');
  if (from > to) throw invalid('end_date', 'Tanggal akhir tidak boleh sebelum tanggal awal');
  if (to > today) throw invalid('end_date', 'Tanggal akhir tidak boleh melewati hari ini');
  const days = countDays(from, to);
  if (days > MAX_CUSTOM_DAYS) throw invalid('end_date', `Rentang paling panjang ${MAX_CUSTOM_DAYS} hari`);
  const unit: BucketUnit = days === 1 ? 'hour' : days <= 62 ? 'day' : days <= 184 ? 'week' : 'month';
  return { from, to, unit, back: (date: string) => addDays(date, -days) };
};

/** `back` memindahkan sebuah tanggal ke periode pembandingnya */
const resolveRange = (query: DashboardQuery, today: string) => {
  const lastDays = (days: number, unit: BucketUnit) => ({
    from: addDays(today, 1 - days), to: today, unit, back: (date: string) => addDays(date, -days),
  });
  switch (query.period ?? '7d') {
    case 'today': return lastDays(1, 'hour');
    case '7d': return lastDays(7, 'day');
    case '30d': return lastDays(30, 'day');
    case '3m': return lastDays(91, 'week');
    case '6m': return { from: `${addMonths(today, -5).slice(0, 8)}01`, to: today, unit: 'month' as const, back: (date: string) => addMonths(date, -6) };
    case 'year': return { from: `${today.slice(0, 5)}01-01`, to: today, unit: 'month' as const, back: (date: string) => addMonths(date, -12) };
    case 'custom': return customRange(query, today);
    default: throw invalid('period', 'Periode tidak dikenal');
  }
};

/**
 * Hari ini belum selesai, jadi pembandingnya berhenti di jam yang sama. Tanpa itu, setiap pagi penjualan
 * selalu terlihat turun.
 */
export const parsePeriod = (query: DashboardQuery, now: Date): DashboardPeriod => {
  const today = wibDate(now);
  const { from, to, unit, back } = resolveRange(query, today);
  const previousLast = wibDayStart(back(to)).getTime();
  const elapsed = to === today ? now.getTime() - wibDayStart(today).getTime() : DAY_MS;
  return {
    from, to, unit,
    start: wibDayStart(from),
    end: new Date(wibDayStart(to).getTime() + DAY_MS),
    previousStart: wibDayStart(back(from)),
    previousEnd: new Date(previousLast + elapsed),
  };
};
