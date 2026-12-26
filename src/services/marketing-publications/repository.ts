import { Op, QueryTypes, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import MarketingPublication, { MarketingPublicationCreationAttributes } from './model';
import MarketingSchedule from '../marketing-schedules/model';
import MarketingSocialAccount from '../marketing-social-accounts/model';
import MarketingContent from '../marketing-contents/model';
import FlexParam from '../flex-params/model';
import { NOT_APPROVED_REASON, postsAutomatically, type ChannelAccount } from './channels';

// jadwal, akun (beserta platformnya) & ringkasan konten ikut di response — cukup untuk kalender tayang
const includeDetail = [
  { model: MarketingSchedule, as: 'schedule', attributes: ['id', 'name', 'require_approval'], required: false, paranoid: false },
  {
    model: MarketingSocialAccount,
    as: 'account',
    // external_id = id Halaman / akun Instagram di platform (bukan rahasia), dipakai saat memposting
    attributes: ['id', 'account_name', 'username', 'avatar_url', 'external_id', 'platform_id', 'publish_mode', 'status', 'is_active'],
    required: false,
    paranoid: false,
    include: [
      { model: FlexParam, as: 'platform', attributes: ['id', 'value_param', 'icon', 'color_icon', 'color_bg_icon', 'photo_url'], required: false },
    ],
  },
  {
    model: MarketingContent,
    as: 'content',
    attributes: ['id', 'brief_id', 'status', 'prompt', 'media_type', 'slides', 'duration_sec', 'result_url', 'thumbnail_url', 'caption', 'error', 'platform_id', 'category_id', 'is_manual'],
    required: false,
    paranoid: false,
  },
];

export const findPublications = async (where: WhereOptions, t?: Transaction) => {
  return MarketingPublication.findAll({ where, include: includeDetail, order: [['scheduled_at', 'ASC'], ['created_at', 'ASC']], transaction: t });
};

export const findPublicationById = async (id: string, t?: Transaction) => {
  return MarketingPublication.findByPk(id, { include: includeDetail, transaction: t });
};

export const updatePublication = async (id: string, data: Partial<MarketingPublicationCreationAttributes>, t?: Transaction) => {
  return MarketingPublication.update(data, { where: { id }, transaction: t });
};

/**
 * Buat tayang bila belum ada (perencana jalan berulang, dan sudah melewati akun yang tayangnya pernah
 * dibatalkan pengguna). true = baris baru dibuat.
 */
export const createPublicationIfMissing = async (data: MarketingPublicationCreationAttributes, t?: Transaction): Promise<boolean> => {
  const rows = await sequelize.query<{ id: string }>(
    `INSERT INTO marketing_publications
       (id, schedule_id, content_id, social_account_id, scheduled_at, status, user_id, owner_id, company_id, created_by, updated_by, created_at, updated_at)
     VALUES (gen_random_uuid(), :schedule_id, :content_id, :social_account_id, :scheduled_at, 'pending', :user_id, :owner_id, :company_id, :created_by, :created_by, now(), now())
     ON CONFLICT (schedule_id, social_account_id, scheduled_at) WHERE status <> 'cancelled' AND deleted_at IS NULL DO NOTHING
     RETURNING id`,
    {
      replacements: {
        schedule_id: data.schedule_id,
        content_id: data.content_id ?? null,
        social_account_id: data.social_account_id,
        scheduled_at: data.scheduled_at,
        user_id: data.user_id,
        owner_id: data.owner_id,
        company_id: data.company_id,
        created_by: data.created_by,
      },
      type: QueryTypes.SELECT,
      transaction: t,
    }
  );
  return rows.length > 0;
};

/**
 * Buang tayang yang belum terjadi (jadwal diubah, dinonaktifkan, atau dihapus) supaya perencana bisa
 * membuatnya lagi sesuai isi jadwal yang baru. Dihapus (soft delete), bukan "cancelled": status itu khusus
 * pembatalan oleh pengguna, yang tidak boleh dibuat ulang perencana. Mengembalikan id konten tayang itu.
 */
export const removeUpcomingPublications = async (schedule_id: string, deleted_by: string, t?: Transaction): Promise<string[]> => {
  const where: WhereOptions = { schedule_id, status: 'pending', scheduled_at: { [Op.gt]: new Date() } };
  const rows = await MarketingPublication.findAll({ where, attributes: ['id', 'content_id'], transaction: t });
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  await MarketingPublication.update({ deleted_by, updated_by: deleted_by }, { where: { id: ids }, transaction: t });
  await MarketingPublication.destroy({ where: { id: ids }, transaction: t });
  return [...new Set(rows.map((row) => row.content_id).filter((id): id is string => Boolean(id)))];
};

// jumlah tayang yang masih berjalan (bukan dibatalkan / dihapus) untuk konten ini
export const countActivePublicationsForContent = async (content_id: string, t?: Transaction) => {
  return MarketingPublication.count({ where: { content_id, status: { [Op.ne]: 'cancelled' } }, transaction: t });
};

/**
 * Ambil satu tayang yang sudah jatuh tempo dan tandai "publishing" dalam satu perintah. SKIP LOCKED: bila
 * ada beberapa instance server, tayang yang sama tidak diposting dua kali. Tayang yang kontennya masih dibuat AI
 * ditunggu (mis. Buat Konten "segera setelah jadi"), paling lama 1 jam setelah jam tayang; yang gambarnya diunggah
 * sendiri ditunggu sampai diunggah.
 */
export const claimDuePublication = async (): Promise<string | null> => {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE marketing_publications SET status = 'publishing', attempts = attempts + 1, updated_at = now()
     WHERE id = (
       SELECT p.id FROM marketing_publications p
       LEFT JOIN marketing_contents c ON c.id = p.content_id
       WHERE p.status = 'pending' AND p.scheduled_at <= now() AND p.deleted_at IS NULL
         AND (c.status IS NULL OR c.status NOT IN ('queued', 'generating') OR (p.scheduled_at < now() - interval '1 hour' AND NOT c.is_manual))
       ORDER BY p.scheduled_at
       LIMIT 1
       FOR UPDATE OF p SKIP LOCKED
     )
     RETURNING id`,
    { type: QueryTypes.SELECT }
  );
  return rows[0]?.id ?? null;
};

// tayang yang terlalu lama "publishing" (server mati di tengah posting) ditandai gagal supaya bisa dicoba ulang
export const failStalePublishing = async (updatedBefore: Date, error: string) => {
  const [, rows] = await MarketingPublication.update(
    { status: 'failed', error, updated_by: 'system' },
    { where: { status: 'publishing', updated_at: { [Op.lt]: updatedBefore } }, returning: true }
  );
  return rows;
};

/** Konten "segera setelah jadi" baru selesai sekarang: jam tayangnya bukan lagi saat kontennya diminta */
export const publishFromNow = (content_id: string, t: Transaction) =>
  MarketingPublication.update({ scheduled_at: new Date() }, { where: { content_id, status: 'pending', scheduled_at: { [Op.lt]: new Date() } }, transaction: t });

/**
 * Konten perlu disetujui bila salah satu tayangnya ke akun yang tidak diposting otomatis (cara tayang manual,
 * atau platform yang belum didukung API). Konten yang semua tujuannya akun otomatis langsung disetujui sistem.
 */
export const contentNeedsApproval = async (content_id: string, t?: Transaction): Promise<boolean> => {
  const rows = await MarketingPublication.findAll({
    where: { content_id, status: { [Op.ne]: 'cancelled' } },
    attributes: ['id'],
    include: [
      {
        model: MarketingSocialAccount,
        as: 'account',
        attributes: ['id', 'publish_mode'],
        required: false,
        paranoid: false,
        include: [{ model: FlexParam, as: 'platform', attributes: ['id', 'value_param'], required: false }],
      },
    ],
    transaction: t,
  });
  return rows.some((row) => {
    const account = row.get('account') as ChannelAccount | null;
    return !account || !postsAutomatically(account);
  });
};

// konten disetujui setelah jam tayang lewat: tayang akun manual yang dilewati karena belum disetujui
// dijalankan lagi, dan worker penerbit langsung menandainya "manual" (siap diunggah pemilik)
export const resumePublicationsAwaitingApproval = async (content_id: string, updated_by: string, t?: Transaction) => {
  await MarketingPublication.update(
    { status: 'pending', error: null, updated_by },
    { where: { content_id, status: 'skipped', error: NOT_APPROVED_REASON }, transaction: t }
  );
};
