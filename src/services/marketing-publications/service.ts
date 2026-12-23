import { Op, Transaction, WhereOptions } from 'sequelize';
import { findPublicationById, findPublications, updatePublication } from './repository';
import MarketingPublication, { PUBLICATION_STATUSES, type PublicationStatus } from './model';
import MarketingSocialAccount from '../marketing-social-accounts/model';
import FlexParam from '../flex-params/model';
import { resolveOwnerId } from '../products/service';
import { assertBranchAccess, branchCondition, branchScope } from '../access/service';
import { postsAutomatically, type ChannelAccount } from './channels';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import type { MarkPublishedInput, PublicationListQuery, Requester } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ACCOUNTS = 20; // akun tujuan per jadwal / per Buat Konten
const MAX_RANGE_DAYS = 62; // satu permintaan kalender maksimal ~2 bulan

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const parseInstant = (value: string | undefined, field: string, fallback: Date): Date => {
  if (!value) return fallback;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw invalid(field, 'Format tanggal tidak valid, gunakan ISO (mis. 2026-12-06)');
  return at;
};

/**
 * Akun sosial media yang BOLEH menayangkan (dipilih di jadwal atau di Buat Konten): milik cabang yang sama & aktif,
 * beserta platformnya. Yang tokennya bermasalah tetap boleh: tayangnya gagal & bisa dicoba ulang.
 */
export const resolvePostingAccounts = async (value: unknown, company_id: string | null, t: Transaction) => {
  if (!Array.isArray(value) || value.length === 0 || value.some((id) => typeof id !== 'string')) {
    throw invalid('account_ids', 'Pilih minimal satu akun sosial media yang boleh menayangkan konten ini');
  }
  const ids = [...new Set((value as string[]).map((id) => id.trim()).filter(Boolean))];
  if (ids.length > MAX_ACCOUNTS) throw invalid('account_ids', `Maksimal ${MAX_ACCOUNTS} akun`);
  const accounts = await MarketingSocialAccount.findAll({
    where: { id: { [Op.in]: ids }, company_id },
    include: [{ model: FlexParam, as: 'platform', attributes: ['id', 'value_param'], required: false }],
    transaction: t,
  });
  if (accounts.length !== ids.length) throw invalid('account_ids', 'Sebagian akun sosial media tidak ditemukan');
  const inactive = accounts.find((account) => !account.is_active);
  if (inactive) throw invalid('account_ids', `Akun ${inactive.account_name} sedang dinonaktifkan`);
  return ids.map((id) => accounts.find((account) => account.id === id)!);
};

const getOwnedPublication = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const publication = await findPublicationById(id, t);
  if (!publication || publication.owner_id !== owner_id) throw new NotFoundError('Jadwal tayang tidak ditemukan');
  await assertBranchAccess(requester, publication.company_id, t, 'Jadwal tayang tidak ditemukan');
  return publication;
};

export const getPublicationsService = async (requester: { user_id: string; role: string }, query: PublicationListQuery, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const now = Date.now();
  const from = parseInstant(query.from, 'from', new Date(now - DAY_MS));
  const to = parseInstant(query.to, 'to', new Date(now + 7 * DAY_MS));
  if (to <= from) throw invalid('to', 'Tanggal akhir harus setelah tanggal awal');
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) throw invalid('to', `Rentang maksimal ${MAX_RANGE_DAYS} hari`);

  const where: WhereOptions = { ...(await branchScope(requester, owner_id, query.company_id, t)), scheduled_at: { [Op.gte]: from, [Op.lte]: to } };
  if (query.schedule_id) Object.assign(where, { schedule_id: query.schedule_id });
  if (query.status) {
    const statuses = query.status.split(',').map((status) => status.trim());
    const wrong = statuses.find((status) => !PUBLICATION_STATUSES.includes(status as PublicationStatus));
    if (wrong) throw invalid('status', `Status "${wrong}" tidak dikenal`);
    Object.assign(where, { status: statuses });
  }
  return findPublications(where, t);
};

// tayang yang gagal / dilewati diposting lagi: segera bila jam tayangnya sudah lewat
export const retryPublicationService = async (id: string, requester: Requester, t: Transaction) => {
  const publication = await getOwnedPublication(id, requester, t);
  if (!['failed', 'skipped'].includes(publication.status)) {
    throw new ConflictError('Tayang ini tidak bisa dicoba ulang', [{ field: 'status', message: 'Hanya tayang yang gagal atau dilewati yang bisa dicoba ulang' }]);
  }
  const content = publication.get('content') as { status: string } | null;
  if (!content) throw invalid('content_id', 'Konten tayang ini sudah dihapus');
  // akun otomatis boleh memakai konten yang belum ditinjau; akun manual menunggu disetujui
  const account = publication.get('account') as ChannelAccount | null;
  const ready = content.status === 'approved' || (content.status === 'draft' && account !== null && postsAutomatically(account));
  if (!ready) {
    throw invalid('content_id', content.status === 'draft' ? 'Setujui kontennya dulu di menu Konten, lalu coba ulang' : 'Buat ulang kontennya dulu di menu Konten, lalu coba ulang');
  }

  const now = new Date();
  await updatePublication(
    id,
    {
      status: 'pending',
      error: null,
      scheduled_at: publication.scheduled_at > now ? publication.scheduled_at : now,
      updated_by: requester.email,
    },
    t
  );
  return findPublicationById(id, t);
};

export const cancelPublicationService = async (id: string, requester: Requester, t: Transaction) => {
  const publication = await getOwnedPublication(id, requester, t);
  if (!['pending', 'failed', 'manual'].includes(publication.status)) {
    throw new ConflictError('Tayang ini tidak bisa dibatalkan', [{ field: 'status', message: 'Tayang yang sudah tayang atau sedang diposting tidak bisa dibatalkan' }]);
  }
  await updatePublication(id, { status: 'cancelled', error: 'Dibatalkan pengguna', updated_by: requester.email }, t);
  return findPublicationById(id, t);
};

// pemilik sudah mengunggah sendiri (akun manual, TikTok, atau posting otomatis yang gagal)
export const markPublishedService = async (id: string, input: MarkPublishedInput, requester: Requester, t: Transaction) => {
  const publication = await getOwnedPublication(id, requester, t);
  if (!['manual', 'failed', 'skipped'].includes(publication.status)) {
    throw new ConflictError('Tayang ini tidak bisa ditandai', [{ field: 'status', message: 'Hanya tayang manual, gagal, atau dilewati yang bisa ditandai sudah tayang' }]);
  }

  let permalink: string | null = null;
  if (input.permalink !== undefined && input.permalink !== null && String(input.permalink).trim()) {
    const raw = String(input.permalink).trim();
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    } catch {
      throw invalid('permalink', 'Link post tidak valid, mis. https://www.instagram.com/p/...');
    }
    if (raw.length > 1000) throw invalid('permalink', 'Maksimal 1000 karakter');
    permalink = raw;
  }

  await updatePublication(
    id,
    { status: 'published', permalink, error: null, published_at: new Date(), updated_by: requester.email },
    t
  );
  return findPublicationById(id, t);
};

// konten dihapus: tayang yang masih menunggu tidak bisa diposting
export const skipPendingPublicationsOfContent = async (content_id: string, reason: string, updated_by: string, t?: Transaction) => {
  await MarketingPublication.update(
    { status: 'skipped', error: reason, updated_by },
    { where: { content_id, status: 'pending' }, transaction: t }
  );
};

// tayang yang sudah tidak berjalan boleh dihapus dari daftar; yang masih menunggu dibatalkan dulu.
// Postingan yang sudah tayang di platform tidak ikut terhapus, hanya catatannya di Luma
const DELETABLE_STATUSES: PublicationStatus[] = ['published', 'failed', 'skipped', 'cancelled', 'manual'];
const MAX_DELETE = 200;

/** Hapus (soft delete) satu atau beberapa tayang milik bisnis ini; mengembalikan jumlah yang terhapus */
export const deletePublicationsService = async (ids: unknown, requester: Requester, t: Transaction): Promise<number> => {
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string')) {
    throw invalid('ids', 'Pilih minimal satu tayang yang akan dihapus');
  }
  const unique = [...new Set(ids as string[])];
  if (unique.length > MAX_DELETE) throw invalid('ids', `Maksimal ${MAX_DELETE} tayang sekali hapus`);

  const { owner_id } = await resolveOwnerId(requester, t);
  const rows = await MarketingPublication.findAll({
    where: { id: { [Op.in]: unique }, owner_id, ...(await branchCondition(requester, 'company_id', t)) },
    attributes: ['id', 'status'],
    transaction: t,
  });
  if (rows.length !== unique.length) throw new NotFoundError('Sebagian tayang tidak ditemukan');
  const running = rows.find((row) => !DELETABLE_STATUSES.includes(row.status));
  if (running) {
    throw new ConflictError('Tayang masih berjalan', [
      { field: 'ids', message: 'Tayang yang masih terjadwal atau sedang diposting tidak bisa dihapus. Batalkan dulu.' },
    ]);
  }

  await MarketingPublication.update({ deleted_by: requester.email, updated_by: requester.email }, { where: { id: unique }, transaction: t });
  return MarketingPublication.destroy({ where: { id: unique }, transaction: t });
};
