import logger from '../../config/logger';
import sequelize from '../../databases';
import {
  readFacebookAudience,
  readFacebookPost,
  readInstagramAudience,
  readInstagramPost,
  type AudienceReading,
  type InsightTarget,
  type PostInsights,
} from '../../clients/meta-insights';
import { wibDate } from '../../utils/time';
import { getUsableAccessTokenService } from '../marketing-social-accounts/service';
import { updatePublication } from '../marketing-publications/repository';
import { findAudienceAccount, findMeasurablePosts, saveSnapshot } from './repository';

const HOUR_MS = 60 * 60 * 1000;
const POST_WINDOW_MS = 30 * 24 * HOUR_MS;
const STORY_WINDOW_MS = 24 * HOUR_MS;
const POSTS_AT_ONCE = 5;

interface InsightSource {
  /** izin login untuk membaca insight, salah satunya cukup */
  scopes: string[];
  audience(target: InsightTarget): Promise<AudienceReading>;
  /** null = platform tidak punya angkanya */
  post(target: InsightTarget, isStory: boolean): Promise<PostInsights | null>;
}

const SOURCES: Record<string, InsightSource> = {
  instagram: {
    scopes: ['instagram_manage_insights', 'instagram_business_manage_insights'],
    audience: readInstagramAudience,
    post: readInstagramPost,
  },
  facebook: {
    scopes: ['read_insights'],
    audience: readFacebookAudience,
    // Story Halaman tidak punya angka per Story
    post: async (target, isStory) => (isStory ? null : readFacebookPost(target)),
  },
};

export const INSIGHT_PLATFORMS = Object.keys(SOURCES);

export const insightPlatform = (account: { get(key: 'platform'): unknown }): string =>
  (account.get('platform') as { value_param?: string } | null)?.value_param?.trim().toLowerCase() ?? '';

/** Facebook membalas data kosong, bukan error, saat izinnya kurang; jadi izin yang tercatat waktu login ikut diperiksa */
const lacksPermission = (scopes: string | null, source: InsightSource): boolean =>
  scopes !== null && !scopes.split(',').some((scope) => source.scopes.includes(scope.trim()));

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const syncPosts = async (accountId: string, accessToken: string, source: InsightSource): Promise<void> => {
  const now = Date.now();
  const posts = await findMeasurablePosts(accountId, new Date(now - POST_WINDOW_MS), new Date(now - STORY_WINDOW_MS));
  for (let start = 0; start < posts.length; start += POSTS_AT_ONCE) {
    await Promise.all(
      posts.slice(start, start + POSTS_AT_ONCE).map(async (post) => {
        try {
          const insights = await source.post({ externalId: post.external_post_id, accessToken }, post.isStory);
          // angka yang pernah terbaca tidak dihapus oleh pembacaan yang kosong
          if (insights) await updatePublication(post.id, { insights, insights_at: new Date(), updated_by: 'system' });
        } catch (err) {
          // satu postingan yang sudah dihapus di platform tidak menggagalkan yang lain
          logger.warn(`[marketing-audience] postingan ${post.id}: ${errorMessage(err)}`);
        }
      })
    );
  }
};

/** Membaca audiens dan hasil postingan satu akun dari platformnya, lalu menyimpannya sebagai data hari ini */
export const syncAccountAudience = async (accountId: string): Promise<void> => {
  const account = await findAudienceAccount(accountId);
  const source = account && SOURCES[insightPlatform(account)];
  if (!account?.external_id || !source) return;

  // token dibaca dalam transaksi singkat, sebelum memanggil platform
  const accessToken = await sequelize.transaction((t) => getUsableAccessTokenService(accountId, t));
  const reading = await source.audience({ externalId: account.external_id, accessToken });
  await saveSnapshot({
    social_account_id: account.id,
    snapshot_date: wibDate(new Date()),
    ...reading,
    ...(lacksPermission(account.scopes, source) && { status: 'need_permission' as const }),
    owner_id: account.owner_id,
    company_id: account.company_id,
  });
  await syncPosts(account.id, accessToken, source);
};

/** Akun yang baru dihubungkan langsung dibaca ulang, supaya status izinnya tidak menunggu jadwal 6 jam. Kegagalan dicoba lagi oleh worker */
export const syncConnectedAccounts = async (accountIds: string[]): Promise<void> => {
  for (const id of accountIds) {
    try {
      await syncAccountAudience(id);
    } catch (err) {
      logger.warn(`[marketing-audience] akun ${id}: ${errorMessage(err)}`);
    }
  }
};
