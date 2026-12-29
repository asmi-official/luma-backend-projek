import { addDays, countDays, type DashboardPeriod } from './period';
import type { TimeRow } from './repository';

/** Satu titik grafik: jam (0-23) atau tanggal awal bagian itu */
export interface SeriesPoint {
  hour?: number;
  date?: string;
  revenue: number;
  count: number;
}

const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const QUIET_HOURS = 3;

/** Semua jam dari yang pertama sampai terakhir ada penjualan; jam kosong di antaranya bernilai 0 */
export const hourPoints = (rows: TimeRow[]): (SeriesPoint & { hour: number })[] => {
  const byHour = new Map(rows.filter((row) => row.hour !== null).map((row) => [row.hour!, row]));
  if (byHour.size === 0) return [];
  const first = Math.min(...byHour.keys());
  const last = Math.max(...byHour.keys());
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const row = byHour.get(first + i);
    return { hour: first + i, revenue: row?.revenue ?? 0, count: row?.count ?? 0 };
  });
};

const bucketStart = (date: string, { from, unit }: DashboardPeriod): string => {
  if (unit === 'month') return `${date.slice(0, 8)}01`;
  // minggu dihitung dari hari pertama periode, supaya hanya bagian terakhir yang bisa kurang dari 7 hari
  if (unit === 'week') return addDays(from, Math.floor((countDays(from, date) - 1) / 7) * 7);
  return date;
};

/** Penjualan sepanjang periode menurut period.unit, termasuk bagian yang kosong */
export const seriesPoints = (rows: TimeRow[], period: DashboardPeriod): SeriesPoint[] => {
  if (period.unit === 'hour') return hourPoints(rows);

  const points = new Map<string, SeriesPoint>();
  const byDate = new Map(rows.filter((row) => row.date !== null).map((row) => [row.date!, row]));
  for (let date = period.from; date <= period.to; date = addDays(date, 1)) {
    const start = bucketStart(date, period);
    const point = points.get(start) ?? { date: start, revenue: 0, count: 0 };
    const row = byDate.get(date);
    points.set(start, { ...point, revenue: point.revenue + (row?.revenue ?? 0), count: point.count + (row?.count ?? 0) });
  }
  return [...points.values()];
};

/** Tiga jam berurutan yang paling sepi, dibanding jam tersibuk; null bila jam jualannya terlalu pendek */
export const findQuietHours = (allHours: ReturnType<typeof hourPoints>) => {
  // jam yang hanya berisi uang return bukan jam jualan
  const selling = allHours.filter(({ count }) => count > 0).map(({ hour }) => hour);
  const hours = allHours.filter(({ hour }) => hour >= selling[0]! && hour <= selling[selling.length - 1]!);
  if (hours.length < QUIET_HOURS * 2) return null;
  const peak = hours.reduce((best, point) => (point.count > best.count ? point : best));
  // jam buka dan tutup memang sepi, jadi yang dinilai hanya jam di antaranya
  const windows = hours.slice(1, -QUIET_HOURS).map((point, i) => ({
    from: point.hour,
    to: point.hour + QUIET_HOURS,
    count: hours.slice(i + 1, i + 1 + QUIET_HOURS).reduce((sum, item) => sum + item.count, 0),
  }));
  const quietest = windows.reduce((best, item) => (item.count < best.count ? item : best));
  const belowPeak = Math.round((1 - quietest.count / QUIET_HOURS / peak.count) * 100);
  return belowPeak > 0 ? { ...quietest, peak_hour: peak.hour, peak_count: peak.count, below_peak_percent: belowPeak } : null;
};

/** Rata-rata penjualan per hari dalam seminggu, tertinggi dulu; hanya bila periodenya memuat semua hari */
export const weekdayAverages = (rows: TimeRow[], { from, to }: DashboardPeriod): { day: string; average: number }[] => {
  if (countDays(from, to) < 7) return [];
  const totals = DAYS.map((day) => ({ day, revenue: 0, days: 0 }));
  const byDate = new Map(rows.filter((row) => row.date !== null).map((row) => [row.date!, row.revenue]));
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const total = totals[(new Date(date).getUTCDay() + 6) % 7]!;
    total.revenue += byDate.get(date) ?? 0;
    total.days += 1;
  }
  return totals.map(({ day, revenue, days }) => ({ day, average: Math.round(revenue / days) })).sort((a, b) => b.average - a.average);
};
