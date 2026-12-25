import sequelize from '../../databases';
import logger from '../../config/logger';
import { findRunnableSchedules } from './repository';
import { occurrencesBetween } from './occurrences';
import { wibDate } from '../../utils/time';
import type MarketingSchedule from './model';
import MarketingContent from '../marketing-contents/model';
import { formatIdFor } from '../marketing-contents/formats';
import { createContent } from '../marketing-contents/repository';
import { createContentReferences } from '../marketing-content-references/repository';
import MarketingPublication from '../marketing-publications/model';
import { createPublicationIfMissing } from '../marketing-publications/repository';
import { postsAutomatically } from '../marketing-publications/channels';

/**
 * Perencana jadwal tayang (dipanggil worker marketing-schedule-planner): untuk setiap tayang yang sudah
 * dekat, buat satu konten AI per platform (format mengikuti platform) dan satu baris tayang per akun yang
 * boleh. Jalan berulang tanpa membuat dobel: konten & tayang yang sudah ada dipakai ulang.
 */

// konten dibuat sejauh ini sebelum jam tayang: jadwal dengan akun manual (konten harus disetujui dulu)
// diberi waktu untuk ditinjau; jadwal yang semua akunnya otomatis cukup sebentar sebelum tayang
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

const planSlot = async (schedule: MarketingSchedule, scheduledAt: Date): Promise<void> => {
  const accounts = activeAccounts(schedule);
  if (accounts.length === 0) return;

  // akun yang sudah punya tayang di jam ini tidak dibuatkan lagi, termasuk yang dibatalkan pengguna
  // (tayang yang dibuang karena jadwal diubah sudah terhapus, jadi dibuat ulang)
  const existing = await MarketingPublication.findAll({
    where: { schedule_id: schedule.id, scheduled_at: scheduledAt },
    attributes: ['social_account_id'],
  });
  const planned = new Set(existing.map((row) => row.social_account_id));
  const missing = accounts.filter((account) => !planned.has(account.id));
  if (missing.length === 0) return;

  const byPlatform = new Map<string, typeof missing>();
  for (const account of missing) byPlatform.set(account.platform_id, [...(byPlatform.get(account.platform_id) ?? []), account]);

  const brief = schedule.get('brief') as { version?: number; brand_colors?: string[] } | null;
  const references = (schedule.get('references') as { asset_id: string }[] | undefined) ?? [];

  for (const [platform_id, platformAccounts] of byPlatform) {
    const t = await sequelize.transaction();
    try {
      // satu konten per platform per tayang (unique index mkt_content_schedule_slot_unique)
      let content = await MarketingContent.findOne({
        where: { schedule_id: schedule.id, scheduled_at: scheduledAt, platform_id },
        transaction: t,
      });
      if (!content) {
        content = await createContent(
          {
            brief_id: schedule.brief_id,
            brief_version: brief?.version ?? 1,
            platform_id,
            format_id: await formatIdFor(platformAccounts[0]?.platform?.value_param ?? '', schedule.media_type),
            category_id: schedule.category_id,
            // kosong: worker pembuat konten meminta ide dari AI dulu
            prompt: schedule.theme ?? '',
            brand_colors: brief?.brand_colors ?? [],
            media_type: schedule.media_type,
            slide_count: schedule.slide_count,
            duration_sec: schedule.duration_sec,
            story_template: schedule.story_template,
            with_text_overlay: schedule.with_text_overlay,
            with_music: schedule.with_music,
            status: 'queued',
            schedule_id: schedule.id,
            scheduled_at: scheduledAt,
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
          references.map((reference, position) => ({ content_id: content!.id, asset_id: reference.asset_id, position, created_by: 'system' })),
          t
        );
      }
      for (const account of platformAccounts) {
        await createPublicationIfMissing(
          {
            schedule_id: schedule.id,
            content_id: content.id,
            social_account_id: account.id,
            scheduled_at: scheduledAt,
            user_id: schedule.user_id,
            owner_id: schedule.owner_id,
            company_id: schedule.company_id,
            created_by: 'system',
            updated_by: 'system',
          },
          t
        );
      }
      await t.commit();
    } catch (err) {
      await t.rollback();
      throw err;
    }
  }
};

export const planSchedules = async (): Promise<number> => {
  const now = new Date();
  const horizon = new Date(now.getTime() + APPROVAL_LEAD_MS);
  const schedules = await findRunnableSchedules(wibDate(horizon), wibDate(now));

  let planned = 0;
  for (const schedule of schedules) {
    const lead = activeAccounts(schedule).some((account) => !postsAutomatically(account)) ? APPROVAL_LEAD_MS : AUTO_LEAD_MS;
    for (const scheduledAt of occurrencesBetween(schedule, now, new Date(now.getTime() + lead))) {
      try {
        await planSlot(schedule, scheduledAt);
        planned += 1;
      } catch (err) {
        // satu jadwal yang bermasalah tidak menghentikan jadwal lain
        logger.error(
          `[schedule-planner] jadwal ${schedule.id} jam ${scheduledAt.toISOString()} gagal direncanakan: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }
  return planned;
};
