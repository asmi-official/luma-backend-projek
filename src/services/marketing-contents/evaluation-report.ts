import { QueryTypes } from 'sequelize';
import sequelize from '../../databases';
import { assertUuid } from '../../utils/quantity';
import {
  comparePosts,
  EVALUATION_RULES,
  evaluationInstructions,
  evaluationRequest,
  findMeasuredPosts,
  MEASURED_POST,
  MEASURED_WINDOW,
  rankPosts,
  type MeasuredPost,
  type PostScope,
} from './evaluation';

/**
 * Evaluasi konten untuk AI milik Owner (Luma MCP): bahan dan perintah yang sama persis dengan yang dipakai AI Luma
 * sebelum membuat konten (evaluation.ts), untuk setiap cabang, platform, dan postingan/Story yang punya hasil tayang.
 * Dengan begitu Claude, ChatGPT, atau AI lain menilai dari data dan aturan yang sama, bukan versi sendiri.
 */

const MAX_TOPIC_LENGTH = 300;

interface EvaluationGroup {
  company_id: string | null;
  branch: string | null;
  platform_id: string;
  platform: string;
  is_story: boolean;
}

interface SavedEvaluation {
  company_id: string | null;
  platform_id: string;
  is_story: boolean;
  evaluation: string;
  created_at: Date;
}

export interface EvaluationFilter {
  company_id?: unknown;
  platform?: unknown;
}

// kelompok yang dinilai AI Luma: cabang yang menayangkan, platform konten, dan Story terpisah dari postingan biasa
const findGroups = (owner_id: string, company_id: string | null | undefined, platform: string | null) =>
  sequelize.query<EvaluationGroup>(
    `SELECT DISTINCT p.company_id, co.company_name AS branch, c.platform_id, pf.value_param AS platform, (c.media_type = 'story') AS is_story
       FROM marketing_publications p
       JOIN marketing_contents c ON c.id = p.content_id
       JOIN flex_params pf ON pf.id = c.platform_id
       LEFT JOIN companies co ON co.id = p.company_id
      WHERE p.owner_id = :owner_id AND p.deleted_at IS NULL AND ${MEASURED_POST}
        AND (CAST(:company_id AS uuid) IS NULL OR p.company_id = CAST(:company_id AS uuid))
        AND (CAST(:platform AS text) IS NULL OR pf.value_param ILIKE :platform)
      ORDER BY branch NULLS FIRST, platform, is_story`,
    { replacements: { owner_id, company_id: company_id ?? null, platform, ...MEASURED_WINDOW }, type: QueryTypes.SELECT }
  );

// pelajaran terakhir yang ditulis AI Luma sendiri untuk setiap kelompok, supaya bisa dibandingkan
const findSavedEvaluations = (owner_id: string) =>
  sequelize.query<SavedEvaluation>(
    `SELECT DISTINCT ON (company_id, platform_id, media_type = 'story') company_id, platform_id, (media_type = 'story') AS is_story, evaluation, created_at
       FROM marketing_contents
      WHERE owner_id = :owner_id AND deleted_at IS NULL AND evaluation IS NOT NULL
      ORDER BY company_id, platform_id, media_type = 'story', created_at DESC`,
    { replacements: { owner_id }, type: QueryTypes.SELECT }
  );

const wibTime = (at: Date): string =>
  `${new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(at))} WIB`;

const describePosts = (posts: MeasuredPost[]) =>
  rankPosts(posts).map(({ published_at, media_type, category, topic, insights }, index) => ({
    rank: index + 1,
    published_at: wibTime(published_at),
    media_type,
    category,
    topic: (topic ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_LENGTH) || null,
    insights,
  }));

const sameGroup = (a: Pick<EvaluationGroup, 'company_id' | 'platform_id' | 'is_story'>, b: typeof a) =>
  a.company_id === b.company_id && a.platform_id === b.platform_id && a.is_story === b.is_story;

const describeGroup = async (owner_id: string, group: EvaluationGroup, saved: SavedEvaluation[]) => {
  const scope: PostScope = { owner_id, company_id: group.company_id, platform_id: group.platform_id, isStory: group.is_story };
  const posts = await findMeasuredPosts(scope);
  const comparison = comparePosts(posts);
  const latest = saved.find((row) => sameGroup(row, group));
  return {
    company_id: group.company_id,
    branch: group.branch,
    platform: group.platform,
    placement: group.is_story ? 'story' : 'feed',
    measured_posts: posts.length,
    luma_prompt: comparison && { system: evaluationInstructions(group.platform, comparison), user: evaluationRequest(group.platform) },
    not_enough_data:
      comparison === null ? `Butuh minimal ${EVALUATION_RULES.min_posts} postingan yang sudah terukur, baru ada ${posts.length}` : null,
    latest_luma_evaluation: latest ? { text: latest.evaluation, written_at: wibTime(latest.created_at) } : null,
    posts: describePosts(posts),
  };
};

/** Semua kelompok yang punya hasil tayang, berurutan cabang lalu platform. Owner melihat semua cabangnya */
export const contentEvaluationReport = async (owner_id: string, filter: EvaluationFilter) => {
  const company_id = filter.company_id ? assertUuid(filter.company_id, 'company_id', 'Cabang') : null;
  const platform = typeof filter.platform === 'string' && filter.platform.trim() ? filter.platform.trim().replace(/[\\%_]/g, '\\$&') : null;
  const [groups, saved] = await Promise.all([findGroups(owner_id, company_id, platform), findSavedEvaluations(owner_id)]);
  // berurutan: kelompoknya sedikit, dan server kecil
  const evaluations = [];
  for (const group of groups) evaluations.push(await describeGroup(owner_id, group, saved));
  return { rules: EVALUATION_RULES, groups: evaluations };
};
