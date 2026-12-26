import { Op, QueryTypes, Transaction, WhereOptions, OrderItem, fn, col, literal } from 'sequelize';
import sequelize from '../../databases';
import MarketingContent, { MarketingContentCreationAttributes, MarketingContentStatus } from './model';
import MarketingContentReference from '../marketing-content-references/model';
import MarketingAsset from '../marketing-assets/model';
import MarketingBrief from '../marketing-briefs/model';
import McpConnection from '../mcp-connections/model';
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
  { model: MarketingSchedule, as: 'schedule', attributes: ['id', 'name', 'require_approval', 'with_story'], required: false, paranoid: false },
  { model: McpConnection, as: 'maker', attributes: ['id', 'name'], required: false },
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

// konten yang belum mulai dibuat AI dan tidak dipakai tayang lain
export const deleteUnusedQueuedContents = async (ids: string[], deleted_by: string, t?: Transaction): Promise<void> => {
  if (ids.length === 0) return;
  await sequelize.query(
    `UPDATE marketing_contents c SET deleted_at = now(), deleted_by = :deleted_by, updated_at = now()
     WHERE c.id IN (:ids) AND c.status = 'queued' AND c.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM marketing_publications p WHERE p.content_id = c.id AND p.status <> 'cancelled' AND p.deleted_at IS NULL
       )`,
    { replacements: { ids, deleted_by }, transaction: t }
  );
};

/**
 * Konten jadwal yang gagal (biasanya kuota gambar AI habis) masuk antrean lagi selama tayangnya masih menunggu.
 * Video tidak ikut, karena setiap percobaan bisa memakai kuota video harian.
 */
export const requeueFailedScheduleContents = async (failedBefore: Date, createdAfter: Date): Promise<number> => {
  const [, count] = await sequelize.query(
    `UPDATE marketing_contents c SET status = 'queued', error = NULL, updated_at = now(), updated_by = 'system'
     WHERE c.status = 'failed' AND c.schedule_id IS NOT NULL AND c.deleted_at IS NULL AND c.media_type <> 'video'
       AND c.scheduled_at > now() AND c.finished_at < :failedBefore AND c.created_at > :createdAfter
       AND EXISTS (
         SELECT 1 FROM marketing_publications p WHERE p.content_id = c.id AND p.status = 'pending' AND p.deleted_at IS NULL
       )`,
    { replacements: { failedBefore, createdAfter }, type: QueryTypes.UPDATE }
  );
  return count;
};

/**
 * Ambil satu konten antrean (jam tayang paling dekat, lalu paling lama; stok mingguan jadwal paling akhir supaya
 * tidak menahan konten yang sedang ditunggu pengguna; yang dibuat di luar AI Luma
 * tidak ikut) dan tandai "generating" dalam satu perintah. SKIP LOCKED: bila ada beberapa instance server, konten yang sama tidak dikerjakan dua kali.
 */
export const claimNextQueuedContent = async (): Promise<string | null> => {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE marketing_contents SET status = 'generating', started_at = now(), updated_at = now()
     WHERE id = (
       SELECT id FROM marketing_contents
       WHERE status = 'queued' AND mcp_connection_id IS NULL AND NOT is_manual AND deleted_at IS NULL
       ORDER BY (schedule_id IS NOT NULL AND scheduled_at > now() + interval '24 hours'), scheduled_at NULLS LAST, created_at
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

/** AI yang permintaannya belum disampaikan, dikumpulkan per AI. Yang baru saja masuk ditunggu, supaya seminggu konten cukup satu panggilan */
export const findMakersToCall = async (quietSeconds: number): Promise<string[]> => {
  const rows = await sequelize.query<{ mcp_connection_id: string }>(
    `SELECT mcp_connection_id FROM marketing_contents
     WHERE status = 'queued' AND mcp_connection_id IS NOT NULL AND mcp_called_at IS NULL AND deleted_at IS NULL
     GROUP BY mcp_connection_id
     HAVING max(updated_at) < now() - make_interval(secs => :quietSeconds)`,
    { replacements: { quietSeconds }, type: QueryTypes.SELECT }
  );
  return rows.map((row) => row.mcp_connection_id);
};

/** Ditandai sebelum memanggil, supaya dua server tidak memanggil AI yang sama dua kali */
export const markMakerCalled = async (mcp_connection_id: string): Promise<string[]> => {
  const [, rows] = await MarketingContent.update(
    { mcp_called_at: new Date() },
    { where: { mcp_connection_id, status: 'queued', mcp_called_at: null }, returning: ['id'] }
  );
  return rows.map((row) => row.id);
};

/** AI Luma mengambil alih konten yang masih menunggu AI milik Owner */
export const releaseFromMaker = (ids: string[]) =>
  MarketingContent.update({ mcp_connection_id: null, mcp_called_at: null }, { where: { id: ids, status: 'queued' } });

/**
 * Sudah diminta tetapi hasilnya belum datang. Yang jam tayangnya masih lama ditunggu lebih lama; AI yang tidak bisa
 * dipanggil menunggu pemiliknya membuka chat, jadi baru diambil alih saat jam tayangnya dekat.
 */
export const releaseOverdueFromMakers = async (): Promise<string[]> => {
  const rows = await sequelize.query<{ mcp_connection_id: string }>(
    `UPDATE marketing_contents c SET mcp_connection_id = NULL, mcp_called_at = NULL, updated_at = now()
     FROM marketing_contents old LEFT JOIN mcp_connections m ON m.id = old.mcp_connection_id AND m.deleted_at IS NULL
     WHERE old.id = c.id AND c.status = 'queued' AND c.mcp_connection_id IS NOT NULL AND c.deleted_at IS NULL
       AND CASE
         WHEN c.scheduled_at > now() + interval '3 hours' THEN m.callback_id IS NOT NULL AND c.mcp_called_at < now() - interval '2 hours'
         ELSE c.mcp_called_at < now() - interval '45 minutes'
       END
     RETURNING old.mcp_connection_id`,
    { type: QueryTypes.SELECT }
  );
  return [...new Set(rows.map((row) => row.mcp_connection_id))];
};

/** Yang belum diunggah sampai sejam sebelum tayang dibuat AI Luma. "Segera setelah jadi" menunggu pengunggahnya */
export const releaseOverdueManual = () =>
  sequelize.query(
    `UPDATE marketing_contents SET is_manual = false, updated_at = now()
     WHERE status = 'queued' AND is_manual AND deleted_at IS NULL
       AND scheduled_at < now() + interval '1 hour' AND updated_at < now() - interval '45 minutes'`
  );

/**
 * Urutan postingan ini di antara semua postingan brief yang sama (0 = pertama). Platform lain dan Story-nya dihitung
 * satu postingan: jadwal dikenali dari tanggal tayangnya, yang dibuat langsung dari waktu dibuatnya.
 */
export const countPostsBefore = async (content: MarketingContent): Promise<number> => {
  const [row] = await sequelize.query<{ total: number }>(
    `WITH rows AS (
       SELECT id, COALESCE(scheduled_at, created_at) AS at,
              COALESCE(schedule_id::text || (scheduled_at AT TIME ZONE 'Asia/Jakarta')::date, date_trunc('second', created_at)::text) AS post
         FROM marketing_contents WHERE brief_id = :brief_id AND deleted_at IS NULL
     ), posts AS (SELECT post, MIN(at) AS at FROM rows GROUP BY post)
     SELECT COUNT(*)::int AS total FROM posts, posts own
      WHERE own.post = (SELECT post FROM rows WHERE id = :id) AND (posts.at, posts.post) < (own.at, own.post)`,
    { replacements: { id: content.id, brief_id: content.brief_id }, type: QueryTypes.SELECT }
  );
  return row?.total ?? 0;
};

/** Konten usaha ini yang menunggu gambar dari AI milik Owner */
export const findContentsForMakers = (owner_id: string, limit: number) =>
  MarketingContent.findAll({
    where: { owner_id, status: 'queued', mcp_connection_id: { [Op.ne]: null } },
    include: includeDetail,
    order: [literal('"MarketingContent"."scheduled_at" ASC NULLS FIRST'), ['created_at', 'ASC']],
    limit,
  });

export const lockContents = (ids: string[], t: Transaction) =>
  MarketingContent.findAll({ where: { id: ids }, order: [['id', 'ASC']], lock: t.LOCK.UPDATE, transaction: t });
