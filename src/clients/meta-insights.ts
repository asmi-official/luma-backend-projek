import axios, { type AxiosError } from 'axios';
import { facebookUrl, instagramUrl, REQUEST_TIMEOUT_MS, toAppError, type MetaErrorBody } from './meta';

/** Membaca audiens dan hasil postingan dari Halaman Facebook dan akun Instagram */

export const AUDIENCE_DIMENSIONS = ['age', 'gender', 'city', 'country'] as const;
export type AudienceDimension = (typeof AUDIENCE_DIMENSIONS)[number];
/** Jumlah orang per nilai, mis. { age: { "25-34": 120 } }. Dimensi yang tidak diberikan platform tidak ada isinya */
export type Demographics = Partial<Record<AudienceDimension, Record<string, number>>>;

/**
 *   ready           → demografi terbaca
 *   too_small       → platform baru memberi demografi setelah 100 pengikut
 *   need_permission → akun belum memberi izin membaca insight
 *   empty           → izinnya ada, tetapi platform belum punya datanya
 */
export type AudienceStatus = 'ready' | 'too_small' | 'need_permission' | 'empty';

export interface AudienceReading {
  status: AudienceStatus;
  followers: number | null;
  /** jangkauan, tayangan, dan interaksi 28 hari terakhir */
  reach: number | null;
  views: number | null;
  interactions: number | null;
  demographics: { followers?: Demographics; engaged?: Demographics };
}

export type PostInsights = Partial<Record<'reach' | 'views' | 'likes' | 'comments' | 'shares' | 'saves' | 'interactions', number>>;

export interface InsightTarget {
  externalId: string;
  accessToken: string;
}

const MIN_FOLLOWERS = 100;
const DAY_SECONDS = 24 * 60 * 60;
const PERIOD_DAYS = 28;

interface InsightRow {
  name: string;
  values?: { value: number | Record<string, number> }[];
  total_value?: { value?: number; breakdowns?: { results?: { dimension_values: string[]; value: number }[] }[] };
}

const errorCode = (err: unknown): number => (err as AxiosError<MetaErrorBody>).response?.data?.error?.code ?? 0;
const isPermissionError = (err: unknown): boolean => {
  const code = errorCode(err);
  return code === 10 || (code >= 200 && code < 300);
};
/** Platform menjawab, tetapi menolak metriknya (belum cukup data, atau metriknya sudah dihapus): dianggap tidak ada data */
const isRefusedMetric = (err: unknown): boolean => isPermissionError(err) || errorCode(err) === 100;

const get = async <T>(url: string, accessToken: string, params: Record<string, string | number>): Promise<T> => {
  const { data } = await axios.get<T>(url, { params: { ...params, access_token: accessToken }, timeout: REQUEST_TIMEOUT_MS });
  return data;
};

const getInsights = async (url: string, accessToken: string, params: Record<string, string | number>): Promise<InsightRow[]> =>
  (await get<{ data?: InsightRow[] }>(url, accessToken, params)).data ?? [];

const orEmpty = async (rows: Promise<InsightRow[]>): Promise<InsightRow[]> => {
  try {
    return await rows;
  } catch (err) {
    if (isRefusedMetric(err)) return [];
    throw err;
  }
};

/** Nilai terbaru satu metrik, baik yang dibalas sebagai total_value maupun deret harian */
const latest = (rows: InsightRow[], name: string): number | null => {
  const row = rows.find((item) => item.name === name);
  const value = row?.total_value?.value ?? row?.values?.slice(-1)[0]?.value;
  return typeof value === 'number' ? value : null;
};

const hasValues = (demographics: Demographics | undefined): boolean => Object.keys(demographics ?? {}).length > 0;

// ---------- Instagram ----------

// token Instagram Login berawalan "IG"; token Login Terpadu dibaca lewat Graph API Facebook
const igUrl = (accessToken: string, path: string) => (accessToken.startsWith('IG') ? instagramUrl(path) : facebookUrl(path));

const instagramDemographics = async ({ externalId, accessToken }: InsightTarget, metric: string): Promise<Demographics> => {
  const url = igUrl(accessToken, `/${encodeURIComponent(externalId)}/insights`);
  const entries = await Promise.all(
    AUDIENCE_DIMENSIONS.map(async (breakdown) => {
      const rows = await orEmpty(
        getInsights(url, accessToken, { metric, period: 'lifetime', timeframe: 'this_month', metric_type: 'total_value', breakdown })
      );
      const results = rows[0]?.total_value?.breakdowns?.[0]?.results ?? [];
      return [breakdown, Object.fromEntries(results.map((row) => [row.dimension_values[0] ?? '', row.value]))] as const;
    })
  );
  return Object.fromEntries(entries.filter(([, values]) => Object.keys(values).length > 0));
};

export const readInstagramAudience = async (target: InsightTarget): Promise<AudienceReading> => {
  const { externalId, accessToken } = target;
  const path = `/${encodeURIComponent(externalId)}`;
  try {
    const { followers_count: followers = null } = await get<{ followers_count?: number }>(igUrl(accessToken, path), accessToken, {
      fields: 'followers_count',
    });
    const base = { followers, reach: null, views: null, interactions: null, demographics: {} };

    const until = Math.floor(Date.now() / 1000);
    let rows: InsightRow[];
    try {
      rows = await getInsights(igUrl(accessToken, `${path}/insights`), accessToken, {
        metric: 'reach,views,total_interactions',
        period: 'day',
        metric_type: 'total_value',
        since: until - PERIOD_DAYS * DAY_SECONDS,
        until,
      });
    } catch (err) {
      if (isPermissionError(err)) return { ...base, status: 'need_permission' };
      throw err;
    }
    const totals = { reach: latest(rows, 'reach'), views: latest(rows, 'views'), interactions: latest(rows, 'total_interactions') };
    if ((followers ?? 0) < MIN_FOLLOWERS) return { ...base, ...totals, status: 'too_small' };

    const [followerGroups, engagedGroups] = await Promise.all([
      instagramDemographics(target, 'follower_demographics'),
      instagramDemographics(target, 'engaged_audience_demographics'),
    ]);
    return {
      ...base,
      ...totals,
      status: hasValues(followerGroups) || hasValues(engagedGroups) ? 'ready' : 'empty',
      demographics: { followers: followerGroups, engaged: engagedGroups },
    };
  } catch (err) {
    throw toAppError(err, 'Instagram');
  }
};

/** null = platform belum punya angkanya (mis. Story yang penontonnya kurang dari 5) */
export const readInstagramPost = async ({ externalId, accessToken }: InsightTarget, isStory: boolean): Promise<PostInsights | null> => {
  const metric = isStory ? 'reach,views,replies,shares,total_interactions' : 'reach,views,likes,comments,shares,saved,total_interactions';
  try {
    const rows = await orEmpty(getInsights(igUrl(accessToken, `/${encodeURIComponent(externalId)}/insights`), accessToken, { metric }));
    return compact({
      reach: latest(rows, 'reach'),
      views: latest(rows, 'views'),
      likes: latest(rows, 'likes'),
      comments: latest(rows, isStory ? 'replies' : 'comments'),
      shares: latest(rows, 'shares'),
      saves: latest(rows, 'saved'),
      interactions: latest(rows, 'total_interactions'),
    });
  } catch (err) {
    throw toAppError(err, 'Instagram');
  }
};

const compact = (values: Record<keyof PostInsights, number | null>): PostInsights | null => {
  const known = Object.entries(values).filter(([, value]) => value !== null);
  return known.length > 0 ? (Object.fromEntries(known) as PostInsights) : null;
};

// ---------- Facebook Page ----------

// Meta menghapus umur dan gender pengikut Halaman (November 2025), jadi yang tersisa hanya daerahnya
const PAGE_DEMOGRAPHICS = { city: 'page_follows_city', country: 'page_follows_country' } as const;
const PAGE_TOTALS = { reach: 'page_total_media_view_unique', views: 'page_media_view', interactions: 'page_post_engagements' } as const;

export const readFacebookAudience = async ({ externalId, accessToken }: InsightTarget): Promise<AudienceReading> => {
  const path = `/${encodeURIComponent(externalId)}`;
  const insightsUrl = facebookUrl(`${path}/insights`);
  try {
    const { followers_count: followers = null } = await get<{ followers_count?: number }>(facebookUrl(path), accessToken, {
      fields: 'followers_count',
    });
    const base = { followers, reach: null, views: null, interactions: null, demographics: {} };

    // satu metrik yang ditolak menggagalkan seluruh permintaan, jadi diminta satu per satu. Izinnya sama untuk semua
    const total = (metric: string) => getInsights(insightsUrl, accessToken, { metric, period: 'days_28' });
    let first: InsightRow[];
    try {
      first = await total(PAGE_TOTALS.views);
    } catch (err) {
      if (isPermissionError(err)) return { ...base, status: 'need_permission' };
      if (!isRefusedMetric(err)) throw err;
      first = [];
    }
    const [reachRows, interactionRows] = await Promise.all([orEmpty(total(PAGE_TOTALS.reach)), orEmpty(total(PAGE_TOTALS.interactions))]);
    const totals = {
      reach: latest(reachRows, PAGE_TOTALS.reach),
      views: latest(first, PAGE_TOTALS.views),
      interactions: latest(interactionRows, PAGE_TOTALS.interactions),
    };
    if ((followers ?? 0) < MIN_FOLLOWERS) return { ...base, ...totals, status: 'too_small' };

    const groups: Demographics = {};
    await Promise.all(
      (Object.keys(PAGE_DEMOGRAPHICS) as (keyof typeof PAGE_DEMOGRAPHICS)[]).map(async (dimension) => {
        const rows = await orEmpty(getInsights(insightsUrl, accessToken, { metric: PAGE_DEMOGRAPHICS[dimension], period: 'day' }));
        const value = rows[0]?.values?.slice(-1)[0]?.value;
        if (value && typeof value === 'object' && Object.keys(value).length > 0) groups[dimension] = value;
      })
    );
    return { ...base, ...totals, status: hasValues(groups) ? 'ready' : 'empty', demographics: { followers: groups } };
  } catch (err) {
    throw toAppError(err, 'Facebook');
  }
};

/** Suka, komentar, dan bagikan cukup dengan izin membaca Halaman; jangkauan dan tayangan butuh izin insight */
export const readFacebookPost = async ({ externalId, accessToken }: InsightTarget): Promise<PostInsights | null> => {
  const path = `/${encodeURIComponent(externalId)}`;
  type Count = { summary?: { total_count?: number } };
  type Fields = { shares?: { count?: number }; reactions?: Count; comments?: Count };
  // satu kolom yang ditolak menggagalkan kolom lain di permintaan yang sama, dan tiap kolom butuh izin berbeda
  const readField = async (fields: string): Promise<Fields | null> => {
    try {
      return await get<Fields>(facebookUrl(path), accessToken, { fields });
    } catch (err) {
      if (isRefusedMetric(err)) return null;
      throw err;
    }
  };
  try {
    const [reactionCount, commentCount, shareCount, reachRows, viewRows] = await Promise.all([
      readField('reactions.limit(0).summary(true)'),
      readField('comments.limit(0).summary(true)'),
      readField('shares'),
      orEmpty(getInsights(facebookUrl(`${path}/insights`), accessToken, { metric: 'post_total_media_view_unique', period: 'lifetime' })),
      orEmpty(getInsights(facebookUrl(`${path}/insights`), accessToken, { metric: 'post_media_view', period: 'lifetime' })),
    ]);
    const likes = reactionCount?.reactions?.summary?.total_count ?? null;
    const comments = commentCount?.comments?.summary?.total_count ?? null;
    // Facebook tidak mengirim "shares" untuk postingan yang belum pernah dibagikan
    const shares = shareCount ? (shareCount.shares?.count ?? 0) : null;
    return compact({
      reach: latest(reachRows, 'post_total_media_view_unique'),
      views: latest(viewRows, 'post_media_view'),
      likes,
      comments,
      shares,
      saves: null,
      interactions: [likes, comments, shares].some((value) => value !== null) ? (likes ?? 0) + (comments ?? 0) + (shares ?? 0) : null,
    });
  } catch (err) {
    throw toAppError(err, 'Facebook');
  }
};
