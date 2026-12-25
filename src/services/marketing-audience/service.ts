import { Op, type Transaction, type WhereOptions } from 'sequelize';
import type { Demographics } from '../../clients/meta-insights';
import sequelize from '../../databases';
import { AppError, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, branchScope, resolveOwnerId } from '../access/service';
import type MarketingSocialAccount from '../marketing-social-accounts/model';
import { findAudienceAccount, findAudienceAccounts, findLatestSnapshots, findPublishedPosts, findSnapshotUpdatedAfter } from './repository';
import { INSIGHT_PLATFORMS, insightPlatform, syncAccountAudience } from './sync';
import type { AudiencePostQuery, AudienceQuery, Requester } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const COMPARE_DAYS = 28;
const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

/** Nilai terbanyak dulu, dengan persen dari semua orang yang datanya diketahui */
const toShares = (values: Record<string, number>) => {
  const total = Object.values(values).reduce((sum, value) => sum + value, 0);
  return Object.entries(values)
    .map(([label, value]) => ({ label, value, percent: total > 0 ? Math.round((value / total) * 1000) / 10 : 0 }))
    .sort((a, b) => b.value - a.value);
};

const demographicShares = (demographics: Demographics | undefined) =>
  Object.fromEntries(Object.entries(demographics ?? {}).map(([dimension, values]) => [dimension, toShares(values)]));

/**
 * Alasan akun tidak punya data audiens yang tidak perlu ditanyakan ke platform:
 *   unsupported  → platform tidak memberi data audiens ke Luma
 *   disconnected → akun manual, nonaktif, atau perlu dihubungkan ulang
 */
const unavailableReason = (account: MarketingSocialAccount): 'unsupported' | 'disconnected' | null => {
  if (!INSIGHT_PLATFORMS.includes(insightPlatform(account))) return 'unsupported';
  return account.publish_mode === 'api' && account.is_active && account.status === 'connected' ? null : 'disconnected';
};

const presentAccounts = async (accounts: MarketingSocialAccount[], t?: Transaction) => {
  const since = wibDate(new Date(Date.now() - COMPARE_DAYS * DAY_MS));
  const snapshots = new Map((await findLatestSnapshots(accounts.map((account) => account.id), since, t)).map((row) => [row.social_account_id, row]));
  return accounts.map((account) => {
    const snapshot = snapshots.get(account.id);
    const canCompare = snapshot?.followers != null && snapshot.followers_before != null;
    return {
      id: account.id,
      account_name: account.account_name,
      username: account.username,
      avatar_url: account.avatar_url,
      platform: account.get('platform'),
      // pending = belum pernah dibaca; data lama tetap tampil walau akunnya sekarang terputus
      status: snapshot?.status ?? unavailableReason(account) ?? 'pending',
      can_refresh: unavailableReason(account) === null,
      followers: snapshot?.followers ?? null,
      followers_change: canCompare ? snapshot.followers! - snapshot.followers_before! : null,
      followers_since: canCompare ? snapshot.before_date : null,
      reach: snapshot?.reach ?? null,
      views: snapshot?.views ?? null,
      interactions: snapshot?.interactions ?? null,
      demographics: {
        followers: demographicShares(snapshot?.demographics.followers),
        engaged: demographicShares(snapshot?.demographics.engaged),
      },
      updated_at: snapshot?.updated_at ?? null,
    };
  });
};

export const getAudienceService = async (query: AudienceQuery, requester: Requester, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  return presentAccounts(await findAudienceAccounts(await branchScope(requester, owner_id, query.company_id, t), t), t);
};

const NO_CATEGORY = 'none';

/** Pencarian dan filter log konten; null = tidak ada yang dipilih */
const contentFilter = ({ search, category_id, media_type }: AudiencePostQuery): WhereOptions | null => {
  const keyword = search?.trim().replace(/[\\%_]/g, '\\$&');
  const where = {
    ...(keyword && { caption: { [Op.iLike]: `%${keyword}%` } }),
    ...(category_id && { category_id: category_id === NO_CATEGORY ? null : assertUuid(category_id, 'category_id', 'Kategori') }),
    ...(media_type && { media_type }),
  };
  return Object.keys(where).length > 0 ? where : null;
};

export const getAudiencePostsService = async (
  query: AudiencePostQuery,
  { page, limit }: { page: number; limit: number },
  requester: Requester,
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const where: WhereOptions = { ...(await branchScope(requester, owner_id, query.company_id, t)) };
  if (query.social_account_id) {
    Object.assign(where, { social_account_id: assertUuid(query.social_account_id, 'social_account_id', 'Akun sosial media') });
  }
  return findPublishedPosts(where, contentFilter(query), page, limit, t);
};

/** Tombol Perbarui. Membaca platform tanpa transaksi terbuka, karena bisa memakan beberapa detik */
export const refreshAudienceService = async (id: string, requester: Requester) => {
  assertUuid(id, 'id', 'Akun sosial media');
  const account = await findAudienceAccount(id);
  if (!account) throw new NotFoundError('Akun sosial media tidak ditemukan');
  await sequelize.transaction(async (t) => {
    if (account.owner_id !== (await resolveOwnerId(requester, t))) throw new NotFoundError('Akun sosial media tidak ditemukan');
    await assertBranchAccess(requester, account.company_id, t, 'Akun sosial media tidak ditemukan');
  });
  const reason = unavailableReason(account);
  if (reason === 'unsupported') throw new AppError('Data audiens platform ini belum bisa dibaca Luma', 400);
  if (reason === 'disconnected') throw new AppError('Akun ini perlu dihubungkan dulu di menu Akun Sosial Media', 400);
  if (await findSnapshotUpdatedAfter(id, new Date(Date.now() - REFRESH_COOLDOWN_MS))) {
    throw new AppError('Data baru saja diperbarui, coba lagi beberapa menit lagi', 429);
  }
  await syncAccountAudience(id);
  return (await presentAccounts([account]))[0];
};
