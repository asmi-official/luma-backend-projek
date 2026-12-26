import type { ContentMediaType } from '../marketing-contents/model';
import { STORY_DELAY_MS } from '../marketing-contents/siblings';
import { wibDate } from '../../utils/time';
import type { MarketingScheduleAttributes } from './model';
import { addDays, dayOfWeek, occurrencesBetween, runDaysBefore, toInstant, type ScheduleTiming } from './occurrences';

/** Apa yang tayang dan kapan: satu jam tayang menghasilkan postingan, dan Story-nya bila jadwal memintanya */

const SATURDAY = 6;
// Sabtu + 8 hari = Minggu pekan berikutnya
const SATURDAY_TO_NEXT_SUNDAY = 8;
const STORY_PLATFORMS = ['instagram', 'facebook'];

export interface ScheduleSlot {
  scheduledAt: Date;
  media_type: ContentMediaType;
  category_id: string;
}

export type SlotSchedule = ScheduleTiming & Pick<MarketingScheduleAttributes, 'category_id' | 'category_ids' | 'media_type' | 'with_story'>;

/** Kategori berganti tiap hari tayang, bukan tiap jam, supaya semua konten sehari bertopik sama */
export const categoryOn = (schedule: SlotSchedule, date: string): string =>
  schedule.category_ids[runDaysBefore(schedule, date) % (schedule.category_ids.length || 1)] ?? schedule.category_id;

/** Semua slot dalam rentang (from, to]. Story ikut jam postingannya, jadi boleh lewat sedikit dari `to` */
export const slotsBetween = (schedule: SlotSchedule, from: Date, to: Date): ScheduleSlot[] => {
  const storyDelay = schedule.with_story ? STORY_DELAY_MS : 0;
  // mundur sejauh jeda Story: postingannya bisa sudah tayang sementara Story-nya belum
  return occurrencesBetween(schedule, new Date(from.getTime() - storyDelay), to).flatMap((postAt) => {
    const category_id = categoryOn(schedule, wibDate(postAt));
    const slots: ScheduleSlot[] = [{ scheduledAt: postAt, media_type: schedule.media_type, category_id }];
    if (schedule.with_story) slots.push({ scheduledAt: new Date(postAt.getTime() + storyDelay), media_type: 'story', category_id });
    return slots.filter((slot) => slot.scheduledAt > from);
  });
};

/** Akhir pekan yang sudah waktunya disiapkan: mulai Sabtu, konten sampai Minggu pekan berikutnya dibuat */
export const weeklyHorizon = (now: Date): Date => {
  const today = wibDate(now);
  const lastSaturday = addDays(today, -((dayOfWeek(today) - SATURDAY + 7) % 7));
  return toInstant(addDays(lastSaturday, SATURDAY_TO_NEXT_SUNDAY), '23:59');
};

/** Story hanya ada di Instagram dan Facebook; Facebook boleh memakai satu gambar untuk jadwal slide */
export const mediaTypeFor = (
  schedule: Pick<MarketingScheduleAttributes, 'facebook_single_image' | 'with_story'>,
  slot: Pick<ScheduleSlot, 'media_type'>,
  platformName: string
): ContentMediaType | null => {
  const platform = platformName.trim().toLowerCase();
  if (slot.media_type === 'story' && schedule.with_story && !STORY_PLATFORMS.includes(platform)) return null;
  if (slot.media_type === 'carousel' && schedule.facebook_single_image && platform === 'facebook') return 'image';
  return slot.media_type;
};
