import type { Transaction } from 'sequelize';
import MarketingPublication from '../marketing-publications/model';
import { postsAutomatically, type ChannelAccount } from '../marketing-publications/channels';
import type MarketingSocialAccount from '../marketing-social-accounts/model';
import type MarketingContent from './model';
import type { ContentMediaType } from './model';
import type { Requester } from './types';
import { invalid } from '../../utils/app-error';

/** Tujuan tayang satu konten (akun dan waktunya), dipakai Buat Konten dan Unggah Konten */

const MAX_PUBLISH_AHEAD_DAYS = 60;

/** Waktu tayang dari form; kosong = segera */
export const parsePublishAt = (value: unknown): Date | null => {
  if (!value) return null;
  const publishAt = new Date(String(value));
  if (Number.isNaN(publishAt.getTime())) throw invalid('publish_at', 'Waktu tayang tidak valid');
  if (publishAt.getTime() < Date.now() - 60 * 1000) throw invalid('publish_at', 'Waktu tayang sudah lewat, pilih waktu yang akan datang');
  if (publishAt.getTime() > Date.now() + MAX_PUBLISH_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
    throw invalid('publish_at', `Waktu tayang maksimal ${MAX_PUBLISH_AHEAD_DAYS} hari ke depan`);
  }
  return publishAt;
};

const platformOf = (account: MarketingSocialAccount): string =>
  (account.get('platform') as { value_param: string } | null)?.value_param ?? '';

/** Satu konten dibuat per platform, karena format dan gaya caption mengikuti platformnya */
export const groupByPlatform = (accounts: MarketingSocialAccount[]) => {
  const groups = new Map<string, { platform_id: string; platformName: string; accounts: MarketingSocialAccount[] }>();
  for (const account of accounts) {
    const group = groups.get(account.platform_id) ?? { platform_id: account.platform_id, platformName: platformOf(account), accounts: [] };
    group.accounts.push(account);
    groups.set(account.platform_id, group);
  }
  return [...groups.values()];
};

/** API TikTok hanya menerima video dari Luma, jadi slide dan Story tidak bisa diposting otomatis ke sana */
export const assertAccountsAccept = (accounts: MarketingSocialAccount[], media_type: ContentMediaType): void => {
  if (media_type !== 'carousel' && media_type !== 'story') return;
  const tiktok = accounts.find((account) => {
    const channel: ChannelAccount = { publish_mode: account.publish_mode, platform: { value_param: platformOf(account) } };
    return platformOf(account).trim().toLowerCase() === 'tiktok' && postsAutomatically(channel);
  });
  if (tiktok) throw invalid('account_ids', `Slide dan Story belum bisa diposting ke TikTok. Hapus centang akun ${tiktok.account_name}`);
};

/** Satu tayang per akun untuk konten ini */
export const createContentPublications = (
  content: MarketingContent,
  accounts: MarketingSocialAccount[],
  scheduled_at: Date,
  requester: Requester,
  t: Transaction
) =>
  MarketingPublication.bulkCreate(
    accounts.map((account) => ({
      content_id: content.id,
      social_account_id: account.id,
      scheduled_at,
      user_id: requester.user_id,
      owner_id: content.owner_id,
      company_id: content.company_id,
      created_by: requester.email,
      updated_by: requester.email,
    })),
    { transaction: t }
  );
