import { Op, Transaction, WhereOptions, OrderItem } from 'sequelize';
import {
  createSchedule,
  findAllSchedules,
  findScheduleById,
  updateSchedule,
  deleteSchedule,
  replaceScheduleAccounts,
  replaceScheduleReferences,
} from './repository';
import { SCHEDULE_REPEAT_TYPES, type MarketingScheduleCreationAttributes, type ScheduleRepeatType } from './model';
import type MarketingSchedule from './model';
import { nextOccurrence } from './occurrences';
import { findBriefById } from '../marketing-briefs/repository';
import { resolveContentCategory } from '../marketing-content-categories/service';
import { resolveReferenceAssetIds } from '../marketing-contents/service';
import { parseMediaChoice } from '../marketing-contents/formats';
import { findContentById, deleteContent } from '../marketing-contents/repository';
import { removeUpcomingPublications, countActivePublicationsForContent } from '../marketing-publications/repository';
import { resolvePostingAccounts } from '../marketing-publications/service';
import { resolveOwnerId } from '../products/service';
import { BadRequestError, NotFoundError } from '../../utils/app-error';
import type { Requester, ScheduleInput } from './types';

const MAX_TIMES = 6; // jam tayang per hari
const MAX_THEME_LENGTH = 1000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const toBoolean = (value: unknown, fallback: boolean): boolean => (value === undefined || value === null ? fallback : value === true || value === 'true');

const parseDate = (value: unknown, field: string, label: string): string => {
  if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw invalid(field, `${label} tidak valid, gunakan format YYYY-MM-DD`);
  }
  return value;
};

const parseTimes = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid('publish_times', 'Isi minimal satu jam tayang');
  const wrong = value.find((time) => typeof time !== 'string' || !TIME.test(time));
  if (wrong !== undefined) throw invalid('publish_times', `Jam "${String(wrong)}" tidak valid, gunakan format 24 jam seperti 19:00`);
  const times = [...new Set(value as string[])].sort();
  if (times.length > MAX_TIMES) throw invalid('publish_times', `Maksimal ${MAX_TIMES} jam tayang per hari`);
  return times;
};

const parseDays = (value: unknown): number[] => {
  if (!Array.isArray(value) || value.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw invalid('days_of_week', 'Hari tayang harus angka 0 (Minggu) sampai 6 (Sabtu)');
  }
  const days = [...new Set(value as number[])].sort();
  if (days.length === 0) throw invalid('days_of_week', 'Pilih minimal satu hari tayang');
  return days;
};

const parseSchedule = async (input: ScheduleInput, owner_id: string, requester: Requester, t: Transaction) => {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw invalid('name', 'Nama jadwal wajib diisi');
  if (name.length > 150) throw invalid('name', 'Maksimal 150 karakter');

  if (typeof input.brief_id !== 'string' || !input.brief_id.trim()) throw invalid('brief_id', 'Brief wajib dipilih');
  const brief = await findBriefById(input.brief_id.trim(), t);
  if (!brief || brief.owner_id !== owner_id) throw invalid('brief_id', 'Brief tidak ditemukan');
  if (!brief.is_active) throw invalid('brief_id', `Brief ${brief.brand_name} sedang nonaktif`);
  // tanpa warna brand, AI cenderung meniru warna gambar referensi
  if (brief.brand_colors.length === 0) {
    throw invalid('brief_id', `Isi Warna Brand di brief ${brief.brand_name} dulu: gambar AI memakai warna itu`);
  }

  const category = await resolveContentCategory(input, owner_id, requester, t);

  const theme = typeof input.theme === 'string' ? input.theme.trim() : '';
  if (theme.length > MAX_THEME_LENGTH) throw invalid('theme', `Maksimal ${MAX_THEME_LENGTH} karakter`);

  if (!SCHEDULE_REPEAT_TYPES.includes(input.repeat_type as ScheduleRepeatType)) {
    throw invalid('repeat_type', 'Pilih pengulangan: sekali, harian, atau mingguan');
  }
  const repeat_type = input.repeat_type as ScheduleRepeatType;
  const start_date = parseDate(input.start_date, 'start_date', 'Tanggal mulai');
  const end_date = repeat_type !== 'once' && input.end_date ? parseDate(input.end_date, 'end_date', 'Tanggal selesai') : null;
  if (end_date && end_date < start_date) throw invalid('end_date', 'Tanggal selesai tidak boleh sebelum tanggal mulai');

  const fields = {
    name,
    brief_id: brief.id,
    category_id: category.id,
    theme: theme || null,
    ...parseMediaChoice(input),
    repeat_type,
    days_of_week: repeat_type === 'weekly' ? parseDays(input.days_of_week) : [],
    publish_times: parseTimes(input.publish_times),
    start_date,
    end_date,
    // persetujuan ditentukan cara tayang akun (manual = disetujui dulu), bukan per jadwal: kolom ini tidak dipakai lagi
    require_approval: false,
    is_active: toBoolean(input.is_active, true),
  };
  if (fields.is_active && !nextOccurrence(fields)) {
    throw invalid('start_date', 'Semua jam tayang jadwal ini sudah lewat, pilih tanggal atau jam yang akan datang');
  }

  const accountIds = (await resolvePostingAccounts(input.account_ids, owner_id, t)).map((account) => account.id);
  const referenceIds = await resolveReferenceAssetIds(input.reference_asset_ids, owner_id, t);
  return { fields, accountIds, referenceIds };
};

const getOwnedSchedule = async (id: string, owner_id: string, t: Transaction) => {
  const schedule = await findScheduleById(id, t);
  if (!schedule || schedule.owner_id !== owner_id) throw new NotFoundError('Jadwal tidak ditemukan');
  return schedule;
};

// response jadwal + waktu tayang berikutnya (null = selesai / nonaktif)
const withNextPublish = (schedule: MarketingSchedule) => ({
  ...schedule.toJSON(),
  next_publish_at: schedule.is_active ? nextOccurrence(schedule) : null,
});

/**
 * Tayang yang belum terjadi dibuang saat jadwal diubah, dinonaktifkan, atau dihapus; worker perencana
 * membuatnya lagi sesuai isi jadwal yang baru (konten di jam & platform yang sama dipakai ulang). Konten
 * yang belum mulai dibuat AI dan tidak dipakai tayang lain dihapus supaya tidak membuang kuota AI.
 */
const cancelUpcoming = async (schedule_id: string, updated_by: string, t: Transaction) => {
  const contentIds = await removeUpcomingPublications(schedule_id, updated_by, t);
  for (const content_id of contentIds) {
    const content = await findContentById(content_id, t);
    if (content?.status === 'queued' && (await countActivePublicationsForContent(content_id, t)) === 0) {
      await deleteContent(content_id, updated_by, t);
    }
  }
};

export const createScheduleService = async (input: ScheduleInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const { fields, accountIds, referenceIds } = await parseSchedule(input, owner_id, requester, t);

  const schedule = await createSchedule(
    { ...fields, user_id: requester.user_id, owner_id, created_by: requester.email, updated_by: requester.email } as MarketingScheduleCreationAttributes,
    t
  );
  await replaceScheduleAccounts(schedule.id, accountIds, requester.email, t);
  await replaceScheduleReferences(schedule.id, referenceIds, requester.email, t);

  return withNextPublish((await findScheduleById(schedule.id, t))!);
};

export const getAllSchedulesService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const keyword = search?.trim();
  const { rows, count } = await findAllSchedules(
    { ...where, owner_id, ...(keyword && { name: { [Op.iLike]: `%${keyword}%` } }) },
    order,
    page,
    limit,
    t
  );
  return { rows: rows.map(withNextPublish), count };
};

export const getScheduleByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  return withNextPublish(await getOwnedSchedule(id, owner_id, t));
};

export const updateScheduleService = async (id: string, input: ScheduleInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  await getOwnedSchedule(id, owner_id, t);
  const { fields, accountIds, referenceIds } = await parseSchedule(input, owner_id, requester, t);

  await updateSchedule(id, { ...fields, updated_by: requester.email }, t);
  await replaceScheduleAccounts(id, accountIds, requester.email, t);
  await replaceScheduleReferences(id, referenceIds, requester.email, t);
  await cancelUpcoming(id, requester.email, t);

  return withNextPublish((await findScheduleById(id, t))!);
};

// hentikan / jalankan lagi tanpa mengirim ulang seluruh isi jadwal
export const setScheduleActiveService = async (id: string, is_active: boolean, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const schedule = await getOwnedSchedule(id, owner_id, t);
  if (is_active && !nextOccurrence(schedule)) {
    throw invalid('is_active', 'Semua jam tayang jadwal ini sudah lewat, ubah tanggal atau jamnya dulu');
  }
  await updateSchedule(id, { is_active, updated_by: requester.email }, t);
  if (!is_active) await cancelUpcoming(id, requester.email, t);
  return withNextPublish((await findScheduleById(id, t))!);
};

export const deleteScheduleService = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  await getOwnedSchedule(id, owner_id, t);
  await cancelUpcoming(id, requester.email, t);
  await deleteSchedule(id, requester.email, t);
};
