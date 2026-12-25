import { Op, QueryTypes, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import FlexParam from '../flex-params/model';
import MarketingContent from '../marketing-contents/model';
import MarketingPublication from '../marketing-publications/model';
import MarketingSocialAccount from '../marketing-social-accounts/model';
import MarketingAudienceSnapshot from './model';

const includePlatform = {
  model: FlexParam,
  as: 'platform',
  attributes: ['id', 'value_param', 'icon', 'color_icon', 'color_bg_icon', 'photo_url'],
  required: false,
};

const accountAttributes = ['id', 'account_name', 'username', 'avatar_url', 'publish_mode', 'status', 'is_active', 'external_id', 'scopes', 'owner_id', 'company_id'];

export const findAudienceAccounts = (where: WhereOptions, t?: Transaction) =>
  MarketingSocialAccount.findAll({
    where,
    attributes: accountAttributes,
    include: [includePlatform],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    transaction: t,
  });

export const findAudienceAccount = (id: string, t?: Transaction) =>
  MarketingSocialAccount.findByPk(id, { attributes: accountAttributes, include: [includePlatform], transaction: t });

/** Snapshot terbaru tiap akun, beserta pengikut di snapshot tertua sejak `since` sebagai pembanding */
export const findLatestSnapshots = async (accountIds: string[], since: string, t?: Transaction) => {
  if (accountIds.length === 0) return [];
  return sequelize.query<{
    social_account_id: string;
    status: MarketingAudienceSnapshot['status'];
    followers: number | null;
    reach: number | null;
    views: number | null;
    interactions: number | null;
    demographics: MarketingAudienceSnapshot['demographics'];
    updated_at: Date;
    followers_before: number | null;
    before_date: string | null;
  }>(
    `SELECT DISTINCT ON (s.social_account_id)
            s.social_account_id, s.status, s.followers, s.reach, s.views, s.interactions, s.demographics, s.updated_at,
            before.followers AS followers_before, before.snapshot_date::text AS before_date
       FROM marketing_audience_snapshots s
       LEFT JOIN LATERAL (
         SELECT followers, snapshot_date FROM marketing_audience_snapshots
          WHERE social_account_id = s.social_account_id AND snapshot_date >= :since AND snapshot_date < s.snapshot_date
            AND followers IS NOT NULL
          ORDER BY snapshot_date LIMIT 1
       ) before ON true
      WHERE s.social_account_id IN (:accountIds)
      ORDER BY s.social_account_id, s.snapshot_date DESC`,
    { replacements: { accountIds, since }, type: QueryTypes.SELECT, transaction: t }
  );
};

export const saveSnapshot = (
  data: Pick<
    MarketingAudienceSnapshot,
    'social_account_id' | 'snapshot_date' | 'status' | 'followers' | 'reach' | 'views' | 'interactions' | 'demographics' | 'owner_id' | 'company_id'
  >
) => MarketingAudienceSnapshot.upsert(data, { conflictFields: ['social_account_id', 'snapshot_date'] });

export const findSnapshotUpdatedAfter = (social_account_id: string, after: Date, t?: Transaction) =>
  MarketingAudienceSnapshot.findOne({
    where: { social_account_id, updated_at: { [Op.gt]: after } },
    attributes: ['id'],
    transaction: t,
  });

/** Akun otomatis di platform ini yang audiensnya belum dibaca sejak `before` */
export const findStaleAccountIds = async (platforms: string[], before: Date): Promise<string[]> => {
  const rows = await sequelize.query<{ id: string }>(
    `SELECT a.id
       FROM marketing_social_accounts a
       JOIN flex_params p ON p.id = a.platform_id
      WHERE a.deleted_at IS NULL AND a.is_active AND a.publish_mode = 'api' AND a.status = 'connected'
        AND lower(trim(p.value_param)) IN (:platforms)
        AND NOT EXISTS (
          SELECT 1 FROM marketing_audience_snapshots s WHERE s.social_account_id = a.id AND s.updated_at > :before
        )
      ORDER BY a.id`,
    { replacements: { platforms, before }, type: QueryTypes.SELECT }
  );
  return rows.map((row) => row.id);
};

/** Postingan akun ini yang angkanya masih bisa berubah; angka Story hanya tersedia selama Story-nya tayang */
export const findMeasurablePosts = (social_account_id: string, since: Date, storySince: Date) =>
  MarketingPublication.findAll({
    where: { social_account_id, status: 'published', external_post_id: { [Op.ne]: null }, published_at: { [Op.gte]: since } },
    attributes: ['id', 'external_post_id', 'published_at'],
    include: [{ model: MarketingContent, as: 'content', attributes: ['media_type'], required: false, paranoid: false }],
    order: [['published_at', 'DESC']],
  }).then((rows) =>
    rows
      .map((row) => ({
        id: row.id,
        external_post_id: row.external_post_id!,
        published_at: row.published_at!,
        isStory: (row.get('content') as { media_type?: string } | null)?.media_type === 'story',
      }))
      .filter((row) => !row.isStory || row.published_at >= storySince)
  );

export const findPublishedPosts = (
  where: WhereOptions,
  contentWhere: WhereOptions | null,
  page: number,
  limit: number,
  t: Transaction
) =>
  MarketingPublication.findAndCountAll({
    where: { ...where, status: 'published' },
    attributes: ['id', 'social_account_id', 'published_at', 'permalink', 'insights', 'insights_at'],
    include: [
      {
        model: MarketingContent,
        as: 'content',
        attributes: ['id', 'media_type', 'caption', 'result_url', 'thumbnail_url', 'category_id'],
        // tanpa filter, postingan yang kontennya sudah hilang tetap terdaftar
        ...(contentWhere ? { where: contentWhere, required: true } : { required: false }),
        paranoid: false,
        include: [{ model: FlexParam, as: 'category', attributes: ['id', 'value_param'], required: false }],
      },
      {
        model: MarketingSocialAccount,
        as: 'account',
        attributes: ['id', 'account_name', 'username', 'avatar_url'],
        required: false,
        paranoid: false,
        include: [includePlatform],
      },
    ],
    order: [['published_at', 'DESC NULLS LAST'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
