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
  audience(target: InsightTarget): Promise<AudienceReading>;
  /** null = platform tidak punya angkanya */
  post(target: InsightTarget, isStory: boolean): Promise<PostInsights | null>;
}

const SOURCES: Record<string, InsightSource> = {
  instagram: { audience: readInstagramAudience, post: readInstagramPost },
  // Story Halaman tidak punya angka per Story
  facebook: { audience: readFacebookAudience, post: async (target, isStory) => (isStory ? null : readFacebookPost(target)) },
};

export const INSIGHT_PLATFORMS = Object.keys(SOURCES);

export const insightPlatform = (account: { get(key: 'platform'): unknown }): string =>
  (account.get('platform') as { value_param?: string } | null)?.value_param?.trim().toLowerCase() ?? '';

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
    owner_id: account.owner_id,
    company_id: account.company_id,
  });
  await syncPosts(account.id, accessToken, source);
};
