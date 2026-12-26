import { wibDate } from '../../utils/time';
import type { MarketingScheduleAttributes } from './model';

/**
 * Waktu tayang sebuah jadwal. Tanggal & jam ditulis pengguna dalam WIB (UTC+7, tanpa musim panas),
 * lalu diubah menjadi waktu absolut (Date) untuk disimpan dan dibandingkan.
 */

export const SCHEDULE_UTC_OFFSET = '+07:00';
const DAY_MS = 24 * 60 * 60 * 1000;

// batas pencarian tayang berikutnya (jadwal mingguan selalu ketemu jauh sebelum ini)
const MAX_LOOKAHEAD_DAYS = 400;

export type ScheduleTiming = Pick<MarketingScheduleAttributes, 'repeat_type' | 'days_of_week' | 'publish_times' | 'start_date' | 'end_date'>;

export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export const dayOfWeek = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** apakah jadwal tayang di tanggal WIB ini */
export const runsOn = (timing: ScheduleTiming, date: string): boolean => {
  if (date < timing.start_date) return false;
  if (timing.repeat_type === 'once') return date === timing.start_date;
  if (timing.end_date && date > timing.end_date) return false;
  return timing.repeat_type === 'daily' || timing.days_of_week.includes(dayOfWeek(date));
};

/** jumlah hari tayang sejak jadwal mulai sampai sebelum tanggal ini */
export const runDaysBefore = (timing: ScheduleTiming, date: string): number => {
  const days = Math.round((Date.parse(date) - Date.parse(timing.start_date)) / DAY_MS);
  if (days <= 0 || timing.repeat_type === 'once') return 0;
  if (timing.repeat_type === 'daily') return days;
  // tiap 7 hari berisi semua hari tayang, jadi hanya sisa minggunya yang perlu dihitung satu per satu
  const rest = Array.from({ length: days % 7 }, (_, index) => dayOfWeek(addDays(timing.start_date, index)));
  return Math.floor(days / 7) * timing.days_of_week.length + rest.filter((day) => timing.days_of_week.includes(day)).length;
};

/** tanggal + jam WIB menjadi waktu absolut */
export const toInstant = (date: string, time: string): Date => new Date(`${date}T${time}:00${SCHEDULE_UTC_OFFSET}`);

/** semua waktu tayang dalam rentang (from, to], urut */
export const occurrencesBetween = (timing: ScheduleTiming, from: Date, to: Date): Date[] => {
  const out: Date[] = [];
  for (let date = wibDate(from); date <= wibDate(to); date = addDays(date, 1)) {
    if (!runsOn(timing, date)) continue;
    for (const time of timing.publish_times) {
      const at = toInstant(date, time);
      if (at > from && at <= to) out.push(at);
    }
  }
  return out.sort((a, b) => a.getTime() - b.getTime());
};

/** waktu tayang berikutnya setelah `after`, atau null bila jadwal sudah selesai */
export const nextOccurrence = (timing: ScheduleTiming, after: Date = new Date()): Date | null => {
  let date = wibDate(after);
  for (let i = 0; i < MAX_LOOKAHEAD_DAYS; i += 1, date = addDays(date, 1)) {
    if (timing.repeat_type === 'once' && date > timing.start_date) return null;
    if (timing.end_date && date > timing.end_date) return null;
    if (!runsOn(timing, date)) continue;
    const at = timing.publish_times.map((time) => toInstant(date, time)).find((instant) => instant > after);
    if (at) return at;
  }
  return null;
};
