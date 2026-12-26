import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import { findRunnableSchedules } from './repository';
import { mediaTypeFor, slotsBetween, weeklyHorizon, type ScheduleSlot } from './slots';
import { wibDate } from '../../utils/time';
import type MarketingSchedule from './model';
import MarketingContent from '../marketing-contents/model';
import { formatIdFor } from '../marketing-contents/formats';
import { createContent } from '../marketing-contents/repository';
import { discardContent } from '../marketing-contents/service';
import { createContentReferences } from '../marketing-content-references/repository';
import MarketingPublication from '../marketing-publications/model';
import { countActivePublicationsForContent, createPublicationIfMissing } from '../marketing-publications/repository';
import { postsAutomatically } from '../marketing-publications/channels';

/**
 * Perencana jadwal tayang (dipanggil worker marketing-schedule-planner): untuk setiap tayang yang sudah
 * dekat, buat satu konten AI per platform (format mengikuti platform) dan satu baris tayang per akun yang
 * boleh. Jadwal "siapkan seminggu" merencanakan Senin sampai Minggu sekaligus sejak hari Sabtu. Jalan
 * berulang tanpa membuat dobel: konten & tayang yang sudah ada dipakai ulang.
 */

// konten dibuat sejauh ini sebelum jam tayang: jadwal dengan akun manual (konten harus disetujui dulu)
// diberi waktu untuk ditinjau, begitu juga yang dikerjakan di luar AI Luma; sisanya cukup sebentar sebelum tayang
const APPROVAL_LEAD_MS = 24 * 60 * 60 * 1000;
const AUTO_LEAD_MS = 2 * 60 * 60 * 1000;

type ScheduleAccount = {
  account?: {
    id: string;
    account_name: string;
    platform_id: string;
    publish_mode: string;
    is_active: boolean;
    platform?: { value_param: string } | null;
  } | null;
};

const activeAccounts = (schedule: MarketingSchedule) =>
  ((schedule.get('accounts') as ScheduleAccount[] | undefined) ?? [])
    .map((row) => row.account)
    .filter((account): account is NonNullable<ScheduleAccount['account']> => Boolean(account?.is_active));

type SlotAccount = ReturnType<typeof activeAccounts>[number];
type PlatformSlot = ScheduleSlot & { platform_id: string; accounts: SlotAccount[] };

// konten jadwal ini dari sebelum jadwalnya diubah (stok mingguan bisa sudah jadi) tidak dipakai bila isinya berbeda
const isOutdated = (content: MarketingContent, schedule: MarketingSchedule, slot: PlatformSlot): boolean =>
  content.media_type !== slot.media_type ||
  content.category_id !== slot.category_id ||
  content.brief_id !== schedule.brief_id ||
  (slot.media_type === 'carousel' && content.slide_count !== schedule.slide_count) ||
  Boolean(schedule.theme && content.prompt !== schedule.theme);

const createSlotContent = async (schedule: MarketingSchedule, slot: PlatformSlot, t: Transaction): Promise<MarketingContent> => {
  const brief = schedule.get('brief') as { version?: number; brand_colors?: string[] } | null;
  const references = (schedule.get('references') as { asset_id: string }[] | undefined) ?? [];
  const content = await createContent(
    {
      brief_id: schedule.brief_id,
      brief_version: brief?.version ?? 1,
      platform_id: slot.platform_id,
      format_id: await formatIdFor(slot.accounts[0]?.platform?.value_param ?? '', slot.media_type),
      category_id: slot.category_id,
      // kosong: worker pembuat konten meminta ide dari AI dulu
      prompt: schedule.theme ?? '',
      brand_colors: brief?.brand_colors ?? [],
      media_type: slot.media_type,
      slide_count: slot.media_type === 'carousel' ? schedule.slide_count : null,
      duration_sec: slot.media_type === 'video' ? schedule.duration_sec : null,
      story_template: slot.media_type === 'video' ? schedule.story_template : null,
      with_text_overlay: schedule.with_text_overlay,
      with_music: schedule.with_music,
      mcp_connection_id: schedule.mcp_connection_id,
      is_manual: schedule.is_manual,
      status: 'queued',
      schedule_id: schedule.id,
      scheduled_at: slot.scheduledAt,
      user_id: schedule.user_id,
      owner_id: schedule.owner_id,
      company_id: schedule.company_id,
      // email pembuat jadwal: dipakai worker bila akun AI bisnis Owner perlu dibuat otomatis
      created_by: schedule.created_by,
      updated_by: 'system',
    },
    t
  );
  await createContentReferences(
    references.map((reference, position) => ({ content_id: content.id, asset_id: reference.asset_id, position, created_by: 'system' })),
    t
  );
  return content;
};

// satu konten per platform per tayang (unique index mkt_content_schedule_slot_unique).
// null: konten lama yang isinya berbeda masih dikerjakan AI, dicek lagi di putaran berikutnya
const resolveSlotContent = async (schedule: MarketingSchedule, slot: PlatformSlot, t: Transaction): Promise<MarketingContent | null> => {
  const existing = await MarketingContent.findOne({
    where: { schedule_id: schedule.id, scheduled_at: slot.scheduledAt, platform_id: slot.platform_id },
    transaction: t,
  });
  if (!existing) return createSlotContent(schedule, slot, t);
  if (!isOutdated(existing, schedule, slot) || (await countActivePublicationsForContent(existing.id, t)) > 0) return existing;
  if (existing.status === 'generating') return null;
  await discardContent(existing, 'system', t);
  return createSlotContent(schedule, slot, t);
};

const planPlatformSlot = (schedule: MarketingSchedule, slot: PlatformSlot): Promise<void> =>
  sequelize.transaction(async (t) => {
    const content = await resolveSlotContent(schedule, slot, t);
    if (!content) return;
    for (const account of slot.accounts) {
      await createPublicationIfMissing(
        {
          schedule_id: schedule.id,
          content_id: content.id,
          social_account_id: account.id,
          scheduled_at: slot.scheduledAt,
          user_id: schedule.user_id,
          owner_id: schedule.owner_id,
          company_id: schedule.company_id,
          created_by: 'system',
          updated_by: 'system',
        },
        t
      );
    }
  });

/** Slot dipecah per platform, hanya untuk akun yang belum punya tayang di jam itu */
const missingPlatformSlots = async (schedule: MarketingSchedule, slots: ScheduleSlot[]): Promise<PlatformSlot[]> => {
  const accounts = activeAccounts(schedule);
  if (accounts.length === 0 || slots.length === 0) return [];

  // termasuk tayang yang dibatalkan pengguna, supaya tidak dibuatkan lagi
  // (tayang yang dibuang karena jadwal diubah sudah terhapus, jadi dibuat ulang)
  const existing = await MarketingPublication.findAll({
    where: { schedule_id: schedule.id, scheduled_at: slots.map((slot) => slot.scheduledAt) },
    attributes: ['social_account_id', 'scheduled_at'],
  });
  const planned = new Set(existing.map((row) => `${row.social_account_id} ${row.scheduled_at.getTime()}`));

  return slots.flatMap((slot) => {
    const byPlatform = new Map<string, PlatformSlot>();
    for (const account of accounts) {
      const media_type = mediaTypeFor(schedule, slot, account.platform?.value_param ?? '');
      if (!media_type || planned.has(`${account.id} ${slot.scheduledAt.getTime()}`)) continue;
      const group = byPlatform.get(account.platform_id) ?? { ...slot, media_type, platform_id: account.platform_id, accounts: [] };
      group.accounts.push(account);
      byPlatform.set(account.platform_id, group);
    }
    return [...byPlatform.values()];
  });
};

const horizonOf = (schedule: MarketingSchedule, now: Date): Date => {
  const needsTime = schedule.is_manual || schedule.mcp_connection_id || activeAccounts(schedule).some((account) => !postsAutomatically(account));
  const lead = needsTime ? APPROVAL_LEAD_MS : AUTO_LEAD_MS;
  const nearest = new Date(now.getTime() + lead);
  const weekly = schedule.prepare_weekly ? weeklyHorizon(now) : nearest;
  return weekly > nearest ? weekly : nearest;
};

const planSchedule = async (schedule: MarketingSchedule, now: Date): Promise<number> => {
  let planned = 0;
  for (const slot of await missingPlatformSlots(schedule, slotsBetween(schedule, now, horizonOf(schedule, now)))) {
    try {
      await planPlatformSlot(schedule, slot);
      planned += 1;
    } catch (err) {
      // satu tayang yang bermasalah tidak menghentikan tayang dan jadwal lain
      logger.error(
        `[schedule-planner] jadwal ${schedule.id} jam ${slot.scheduledAt.toISOString()} gagal direncanakan: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  return planned;
};

export const planSchedules = async (now: Date = new Date()): Promise<number> => {
  // cakupan terjauh dari semua jenis jadwal: akhir pekan depan
  const furthest = weeklyHorizon(new Date(now.getTime() + APPROVAL_LEAD_MS));
  let planned = 0;
  for (const schedule of await findRunnableSchedules(wibDate(furthest), wibDate(now))) planned += await planSchedule(schedule, now);
  return planned;
};
