import { Op, QueryTypes, Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import sequelize from '../../databases';
import MarketingContent, { MarketingContentCreationAttributes, MarketingContentStatus } from './model';
import MarketingContentReference from '../marketing-content-references/model';
import MarketingAsset from '../marketing-assets/model';
import MarketingBrief from '../marketing-briefs/model';
import FlexParam from '../flex-params/model';
import MarketingSchedule from '../marketing-schedules/model';
import MarketingPublication from '../marketing-publications/model';
import MarketingSocialAccount from '../marketing-social-accounts/model';
import MarketingContentScene from '../marketing-content-scenes/model';

const PARAM_ATTRIBUTES = ['id', 'value_param', 'description'];

// brief, platform, format, kategori, aset referensi, jadwal & akun tujuan tayang ikut di response. separate: referensi diambil dengan
// query sendiri supaya limit/offset daftar konten tidak terpotong oleh jumlah referensi
const includeDetail = [
  { model: MarketingBrief, as: 'brief', attributes: ['id', 'brand_name', 'version'], required: false, paranoid: false },
  { model: FlexParam, as: 'platform', attributes: PARAM_ATTRIBUTES, required: false, paranoid: false },
  { model: FlexParam, as: 'format', attributes: PARAM_ATTRIBUTES, required: false, paranoid: false },
  { model: FlexParam, as: 'category', attributes: PARAM_ATTRIBUTES, required: false, paranoid: false },
  {
    model: MarketingContentReference,
    as: 'references',
    required: false,
    separate: true,
    order: [['position', 'ASC']] as OrderItem[],
    include: [
      {
        model: MarketingAsset,
        as: 'asset',
        attributes: ['id', 'name', 'media_type', 'file_url', 'thumbnail_url'],
        required: false,
        paranoid: false,
      },
    ],
  },
  { model: MarketingSchedule, as: 'schedule', attributes: ['id', 'name', 'require_approval'], required: false, paranoid: false },
  {
    model: MarketingContentScene,
    as: 'scenes',
    attributes: [
      'id', 'position', 'title', 'duration_sec', 'visual', 'dialog', 'speaker', 'on_screen_text',
      'uses_product', 'music_level', 'status', 'attempts', 'clip_url', 'error', 'finished_at',
    ],
    required: false,
    separate: true,
    order: [['position', 'ASC']] as OrderItem[],
  },
  {
    model: MarketingPublication,
    as: 'publications',
    attributes: ['id', 'social_account_id', 'scheduled_at', 'status', 'permalink', 'error', 'published_at'],
    required: false,
    separate: true,
    where: { status: { [Op.ne]: 'cancelled' } },
    order: [['created_at', 'ASC']] as OrderItem[],
    include: [
      {
        model: MarketingSocialAccount,
        as: 'account',
        attributes: ['id', 'account_name', 'username', 'avatar_url'],
        required: false,
        paranoid: false,
      },
    ],
  },
];

export const createContent = async (data: MarketingContentCreationAttributes, t?: Transaction) => {
  return MarketingContent.create(data, { transaction: t });
};

export const findAllContents = async (where: WhereOptions, order: OrderItem[], page: number, limit: number, t?: Transaction) => {
  return MarketingContent.findAndCountAll({
    where,
    include: includeDetail,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findContentById = async (id: string, t?: Transaction) => {
  return MarketingContent.findByPk(id, { include: includeDetail, transaction: t });
};

// jumlah konten per status untuk seluruh konten cabang itu (tidak ikut filter)
export const countContentsByStatus = async (where: WhereOptions, t?: Transaction) => {
  const rows = (await MarketingContent.findAll({
    where,
    attributes: ['status', [fn('count', col('id')), 'total']],
    group: ['status'],
    raw: true,
    transaction: t,
  })) as unknown as { status: MarketingContentStatus; total: string }[];
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.total)])) as Partial<Record<MarketingContentStatus, number>>;
};

export const updateContent = async (id: string, data: Partial<MarketingContentCreationAttributes>, t?: Transaction) => {
  return MarketingContent.update(data, { where: { id }, transaction: t });
};

export const deleteContent = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingContent.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingContent.destroy({ where: { id }, transaction: t });
};

/**
 * Ambil satu konten antrean (jam tayang paling dekat, lalu paling lama) dan tandai "generating" dalam satu perintah. SKIP LOCKED: bila
 * ada beberapa instance server, konten yang sama tidak dikerjakan dua kali.
 */
export const claimNextQueuedContent = async (): Promise<string | null> => {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE marketing_contents SET status = 'generating', started_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM marketing_contents
       WHERE status = 'queued' AND deleted_at IS NULL
       ORDER BY scheduled_at NULLS LAST, created_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id`,
    { type: QueryTypes.SELECT }
  );
  return rows[0]?.id ?? null;
};

// konten yang terlalu lama "generating" (server mati di tengah proses) ditandai gagal supaya bisa dibuat ulang
export const failStaleGeneratingContents = async (startedBefore: Date) => {
  const [count] = await MarketingContent.update(
    {
      status: 'failed',
      error: 'Proses pembuatan terputus. Silakan buat ulang.',
      finished_at: new Date(),
      updated_by: 'system',
    },
    { where: { status: 'generating', started_at: { [Op.lt]: startedBefore } } }
  );
  return count;
};
