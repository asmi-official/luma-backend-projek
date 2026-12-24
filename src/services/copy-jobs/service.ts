import { Transaction, UniqueConstraintError } from 'sequelize';
import { findCopyById, finishCopy, findCopiesStartedBefore, findRunningCopies, saveCopyProgress } from './repository';
import type { CopyJob, CopyKind, CopyProgress, CopyReport, CopyWork } from './types';
import logger from '../../config/logger';
import sequelize from '../../databases';
import { resolveOwnerId, type Requester } from '../access/service';
import { createNotifications } from '../notifications/repository';
import { AppError, ConflictError, NotFoundError } from '../../utils/app-error';
import { trackProgress } from '../../utils/progress';
import { assertUuid } from '../../utils/quantity';

const MAX_RUNNING_MS = 60 * 60 * 1000;

const KINDS = {
  PRODUCT: { title: 'Produk', item: 'produk', menu: 'Produk' },
  CATEGORY: { title: 'Kategori', item: 'kategori', menu: 'Kategori' },
} as const;

const kindOf = (type: string): CopyKind => (type.startsWith('PRODUCT') ? 'PRODUCT' : 'CATEGORY');

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Mencatat salinan yang mulai berjalan. Satu usaha satu salinan per jenis, dijaga indeks notifications_copy_running_unique */
export const startCopyJob = async (
  kind: CopyKind,
  source: { id: string; company_name: string },
  { owner_id, user_id }: { owner_id: string; user_id: string },
  target_count: number,
  t: Transaction
): Promise<CopyJob> => {
  const { title, menu } = KINDS[kind];
  const source_name = source.company_name;
  try {
    const [notification] = await createNotifications(
      [
        {
          type: `${kind}_COPY_RUNNING`,
          title: `${title} sedang disalin`,
          message: `Dari ${source_name} ke ${target_count} cabang. Hasilnya muncul di sini setelah selesai.`,
          menu,
          reference_id: source.id,
          company_id: source.id,
          owner_id,
          user_id,
          // yang menyalin sudah tahu; yang perlu ditandai baru adalah hasilnya
          read_by: [user_id],
          details: { source_name, progress: 0 },
        },
      ],
      t
    );
    return { id: notification!.id, kind, source_name };
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new ConflictError(`Salin ${KINDS[kind].item} sebelumnya masih berjalan. Tunggu sampai selesai, lalu coba lagi.`);
    throw err;
  }
};

const describeReport = (kind: CopyKind, { source_name, results }: CopyReport) => {
  const { title, item } = KINDS[kind];
  const total = (key: 'copied' | 'updated' | 'skipped' | 'without_category') => results.reduce((sum, result) => sum + (result[key] ?? 0), 0);
  const missing = total('without_category');
  const summary = `Dari ${source_name} ke ${results.length} cabang: ${total('copied')} ${item} baru, ${total('updated')} diperbarui, ${total('skipped')} dilewati.`;
  if (missing === 0) return { type: `${kind}_COPY_DONE` as const, title: `${title} selesai disalin`, message: summary };
  return {
    type: 'PRODUCT_COPY_SKIPPED' as const,
    title: `${missing} produk dilewati saat disalin`,
    message: `${summary} ${missing} di antaranya karena kategorinya belum ada di cabang tujuan.`,
  };
};

const failCopyJob = (id: string, kind: CopyKind, reason: string) =>
  finishCopy(id, {
    type: `${kind}_COPY_FAILED`,
    title: `${KINDS[kind].title} gagal disalin`,
    message: `${reason} Tidak ada ${KINDS[kind].item} yang berubah.`,
    details: null,
  });

const failureReason = (err: unknown): string =>
  err instanceof AppError ? `${(err.errors?.[0]?.message ?? err.message).replace(/\.$/, '')}.` : 'Ada gangguan di server. Coba salin lagi.';

/** Berjalan sesudah balasannya terkirim, jadi hasil maupun errornya sampai lewat notifikasi */
export const runCopyJob = async ({ id, kind, source_name }: CopyJob, work: CopyWork): Promise<void> => {
  const track = (total: number) =>
    trackProgress(total, (progress) => {
      // persen yang gagal disimpan tidak boleh menggagalkan salinannya
      saveCopyProgress(id, { source_name, progress }).catch(() => undefined);
    });

  try {
    await sequelize.transaction(async (t) => {
      const { results, cleanup } = await work(t, track);
      const report = { source_name, results };
      // di transaksi yang sama, supaya kabar berhasil tidak pernah mendahului datanya
      if (!(await finishCopy(id, { ...describeReport(kind, report), details: report }, t))) throw new ConflictError('Salinannya sudah terputus');
      await cleanup?.();
    });
  } catch (err) {
    logger.error(`[copy-jobs] ${kind} ${id} gagal: ${messageOf(err)}`);
    await failCopyJob(id, kind, failureReason(err)).catch((failure: unknown) => logger.error(`[copy-jobs] kabar gagal ${id} tidak tersimpan: ${messageOf(failure)}`));
  }
};

/** Salinan yang sedang berjalan di usaha ini beserta persennya, paling banyak satu per jenis */
export const getRunningCopiesService = async (requester: Requester, t: Transaction): Promise<(CopyProgress & Pick<CopyJob, 'id' | 'kind'>)[]> => {
  const running = await findRunningCopies(await resolveOwnerId(requester, t), t);
  return running.map(({ id, type, details }) => ({ id, kind: kindOf(type), ...(details as CopyProgress) }));
};

/** Satu salinan milik peminta, untuk aplikasi luar yang tidak bisa membuka notifikasi */
export const getCopyService = async (id: string, requester: Requester, t: Transaction) => {
  const copy = await findCopyById(assertUuid(id, 'id', 'Salinan'), await resolveOwnerId(requester, t), requester.user_id, t);
  if (!copy) throw new NotFoundError('Salinan tidak ditemukan');
  const { type, message, details } = copy;
  const status = type.slice(type.lastIndexOf('_') + 1).toLowerCase();
  return { id: copy.id, kind: kindOf(type), status, message, ...details };
};

/** Salinan yang terputus karena server dimulai ulang, atau terlalu lama. Tanpa ini usahanya tidak bisa menyalin lagi */
export const failInterruptedCopies = async (now = new Date()): Promise<void> => {
  const startedAt = now.getTime() - process.uptime() * 1000;
  const interrupted = await findCopiesStartedBefore(new Date(Math.max(startedAt, now.getTime() - MAX_RUNNING_MS)));
  for (const { id, type } of interrupted) {
    await failCopyJob(id, kindOf(type), 'Prosesnya terputus di tengah jalan. Coba salin lagi.');
  }
};
