import type { Transaction } from 'sequelize';
import FlexParam from '../flex-params/model';
import { resolveContentCategory } from '../marketing-content-categories/service';
import type { ContentMediaType } from '../marketing-contents/model';
import { STORY_DELAY_MS } from '../marketing-contents/siblings';
import { invalid } from '../../utils/app-error';
import type MarketingSchedule from './model';
import type { ScheduleRepeatType } from './model';
import type { Requester, ScheduleInput } from './types';

/** Pilihan jadwal untuk konten yang berganti-ganti: kategori bergantian, stok mingguan, Story, satu gambar di Facebook */

const MAX_CATEGORIES = 7;
const DAY_MINUTES = 24 * 60;
const STORY_DELAY_MINUTES = STORY_DELAY_MS / 60_000;

/** Satu kategori (category_id / category_name) atau beberapa yang bergantian (categories) */
export const resolveCategories = async (
  input: ScheduleInput,
  owner: { owner_id: string; company_id: string | null },
  requester: Requester,
  t: Transaction
): Promise<{ category_id: string; category_ids: string[] }> => {
  if (input.categories === undefined || input.categories === null) {
    return { category_id: (await resolveContentCategory(input, owner, requester, t)).id, category_ids: [] };
  }
  if (!Array.isArray(input.categories) || input.categories.length === 0) throw invalid('category_id', 'Kategori wajib dipilih');
  if (input.categories.length > MAX_CATEGORIES) throw invalid('category_id', `Maksimal ${MAX_CATEGORIES} kategori`);

  const ids: string[] = [];
  // satu per satu: nama baru yang diketik dua kali harus menjadi satu kategori
  for (const category of input.categories) ids.push((await resolveContentCategory(category ?? {}, owner, requester, t)).id);
  const unique = [...new Set(ids)];
  return { category_id: unique[0]!, category_ids: unique.length > 1 ? unique : [] };
};

const toMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// satu platform hanya punya satu konten per jam, jadi Story tidak boleh jatuh di jam postingan lain
const assertStoryTimesFree = (publish_times: string[]) => {
  const minutes = new Set(publish_times.map(toMinutes));
  const clash = publish_times.find((time) => minutes.has((toMinutes(time) + STORY_DELAY_MINUTES) % DAY_MINUTES));
  if (clash) {
    throw invalid('publish_times', `Story tayang ${STORY_DELAY_MINUTES} menit setelah postingan ${clash}, bertepatan dengan jam tayang lain. Ubah salah satu jamnya`);
  }
};

export const parseWeeklyOptions = (
  input: ScheduleInput,
  { repeat_type, media_type, publish_times }: { repeat_type: ScheduleRepeatType; media_type: ContentMediaType; publish_times: string[] }
) => {
  const with_story = input.with_story === true && media_type !== 'story';
  if (with_story) assertStoryTimesFree(publish_times);
  return {
    prepare_weekly: input.prepare_weekly === true && repeat_type !== 'once',
    with_story,
    facebook_single_image: input.facebook_single_image === true && media_type === 'carousel',
  };
};

/** Nama semua kategori tiap jadwal, urut giliran; diambil sekaligus untuk satu halaman daftar */
export const attachCategories = async (schedules: MarketingSchedule[], t: Transaction) => {
  const idsOf = (schedule: MarketingSchedule) => (schedule.category_ids.length > 0 ? schedule.category_ids : [schedule.category_id]);
  const rows = await FlexParam.findAll({
    where: { id: [...new Set(schedules.flatMap(idsOf))] },
    attributes: ['id', 'value_param', 'description'],
    // kategori yang sudah dihapus tetap tampil di jadwal lama
    paranoid: false,
    transaction: t,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return schedules.map((schedule) => ({ schedule, categories: idsOf(schedule).flatMap((id) => byId.get(id) ?? []) }));
};
