import { literal, Op, QueryTypes, Transaction, WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Notification, { NotificationCreationAttributes } from './model';
import Company from '../company/model';

export const createNotifications = (data: NotificationCreationAttributes[], t?: Transaction) =>
  Notification.bulkCreate(data, { transaction: t });

const unreadBy = (user_id: string) => literal(`NOT (${sequelize.escape(user_id)}::uuid = ANY(read_by))`);

export const findNotifications = async (where: WhereOptions, user_id: string, page: number, limit: number, t: Transaction) => {
  const rows = await Notification.findAll({
    where,
    include: [{ model: Company, as: 'company', attributes: ['id', 'company_name'], required: false, paranoid: false }],
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
  const count = await Notification.count({ where, transaction: t });
  const unread = await Notification.count({ where: { [Op.and]: [where, unreadBy(user_id)] }, transaction: t });
  return { rows, count, unread };
};

export const markNotificationsRead = (where: WhereOptions, user_id: string, t: Transaction) =>
  Notification.update(
    { read_by: literal(`array_append(read_by, ${sequelize.escape(user_id)}::uuid)`) as unknown as string[] },
    { where: { [Op.and]: [where, unreadBy(user_id)] }, transaction: t }
  );

export const deleteNotificationsBefore = (date: Date) =>
  Notification.destroy({ where: { created_at: { [Op.lt]: date } } });

/** Promo yang berakhir di tanggal itu. Yang tanggalnya diperpanjang akan diingatkan lagi menjelang tanggal barunya */
export const createPromoEndingNotifications = (end_date: string) =>
  sequelize.query(
    `INSERT INTO notifications (id, type, title, message, menu, reference_id, company_id, owner_id, created_at)
     SELECT gen_random_uuid(), 'PROMO_ENDING', 'Promo berakhir besok',
            'Promo "' || p.name || '" berakhir besok. Perpanjang kalau masih ingin dijalankan.',
            'Event Promo', p.id, p.company_id, p.owner_id, now()
     FROM promos p
     WHERE p.status IN ('Aktif', 'Terjadwal') AND p.end_date = :end_date AND p.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.reference_id = p.id AND n.type = 'PROMO_ENDING' AND n.created_at > now() - interval '1 day'
       )`,
    { replacements: { end_date }, type: QueryTypes.INSERT }
  );

/**
 * Status laporan diubah tim Luma langsung di database, jadi perubahannya dibaca dari riwayat statusnya.
 * Hanya yang baru sehari terakhir, supaya riwayat lama tidak ikut terkirim.
 */
export const createFeedbackNotifications = () =>
  sequelize.query(
    `INSERT INTO notifications (id, type, title, message, menu, reference_id, details, owner_id, user_id, created_at)
     SELECT gen_random_uuid(), 'FEEDBACK_STATUS', 'Laporan Anda ' || s.label,
            '"' || f.title || '" ' || s.label || '.' || COALESCE(' ' || NULLIF(TRIM(h.note), ''), ''),
            'Bantuan & Feedback', h.id, jsonb_build_object('feedback_id', f.id),
            f.owner_id, f.user_id, now()
     FROM feedback_status_histories h
     JOIN feedbacks f ON f.id = h.feedback_id AND f.deleted_at IS NULL
     JOIN (VALUES ('reviewing', 'sedang ditinjau'), ('in_progress', 'sedang diproses'),
                  ('resolved', 'sudah selesai'), ('rejected', 'tidak dilanjutkan')) AS s(status, label) ON s.status = h.status
     WHERE h.created_at > now() - interval '1 day' AND h.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.reference_id = h.id AND n.type = 'FEEDBACK_STATUS')`,
    { type: QueryTypes.INSERT }
  );
