import { countDays, type DashboardPeriod } from './period';

/**
 * Menghitung periode panjang di usaha yang ramai bisa beberapa detik, padahal penjualan beberapa menit terakhir hampir
 * tidak mengubah hasilnya. Hasilnya disimpan sebentar, dan yang membukanya bersamaan menunggu satu hitungan yang sama.
 * Periode pendek selalu dihitung baru. Cukup di memori karena backend berjalan sebagai satu proses.
 */
const LONG_PERIOD_DAYS = 32;
const KEEP_MS = 5 * 60 * 1000;

type Entry = { expires: number; figures: Promise<unknown> };

const entries = new Map<string, Entry>();

export const reuseLongPeriod = <T>(company_ids: string[], { from, to }: DashboardPeriod, compute: () => Promise<T>): Promise<T> => {
  if (countDays(from, to) < LONG_PERIOD_DAYS) return compute();

  const now = Date.now();
  for (const [oldKey, entry] of entries) if (entry.expires <= now) entries.delete(oldKey);

  const key = [from, to, ...[...company_ids].sort()].join('|');
  const saved = entries.get(key);
  if (saved) return saved.figures as Promise<T>;

  const figures = compute();
  const entry = { expires: now + KEEP_MS, figures };
  entries.set(key, entry);
  // yang gagal tidak disimpan, supaya permintaan berikutnya menghitung lagi
  figures.catch(() => entries.get(key) === entry && entries.delete(key));
  return figures;
};
