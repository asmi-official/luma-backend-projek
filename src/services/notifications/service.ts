import { Op, Transaction, WhereOptions } from 'sequelize';
import { branchCondition, getAllowedMenus, resolveOwnerId } from '../access/service';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import {
  createFeedbackNotifications,
  createPromoEndingNotifications,
  deleteNotificationsBefore,
  findNotifications,
  markNotificationsRead,
} from './repository';

type Requester = { user_id: string; role: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 90;
const MAX_IDS = 100;

// menu ini punya dua nama di data lama, sama seperti requireMenu di promos/route.ts
const PROMO_MENUS = ['Event Promo', 'Event & Promo'];

/** Milik peminta sendiri, atau untuk semua yang boleh membuka menu dan cabangnya. Owner melihat semua cabang dan menu */
const visibleTo = async (requester: Requester, t: Transaction): Promise<WhereOptions> => {
  const owner_id = await resolveOwnerId(requester, t);
  const menus = await getAllowedMenus(requester, t);
  const menuNames = menus?.some((menu) => PROMO_MENUS.includes(menu)) ? [...menus, ...PROMO_MENUS] : menus;
  const shared = {
    user_id: null,
    ...(menuNames && { menu: { [Op.in]: menuNames } }),
    ...(await branchCondition(requester, 'company_id', t)),
  };
  return { owner_id, [Op.or]: [{ user_id: requester.user_id }, shared] };
};

export const getNotificationsService = async (requester: Requester, page: number, limit: number, t: Transaction) => {
  const { rows, count, unread } = await findNotifications(await visibleTo(requester, t), requester.user_id, page, limit, t);
  // daftar pembacanya tidak dikirim, cukup apakah peminta sudah membacanya
  const notifications = rows.map((row) => {
    const { read_by, owner_id: _owner, user_id: _user, ...notification } = row.toJSON();
    return { ...notification, is_read: read_by.includes(requester.user_id) };
  });
  return { notifications, count, unread };
};

/** Tanpa `ids` berarti semuanya */
export const readNotificationsService = async (requester: Requester, ids: unknown, t: Transaction): Promise<void> => {
  const where = await visibleTo(requester, t);
  if (ids === undefined) {
    await markNotificationsRead(where, requester.user_id, t);
    return;
  }
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS) throw invalid('ids', `ids harus berisi 1 sampai ${MAX_IDS} notifikasi`);
  const id = ids.map((value) => assertUuid(value, 'ids', 'Notifikasi'));
  await markNotificationsRead({ [Op.and]: [where, { id }] }, requester.user_id, t);
};

/** Dipakai worker: kabar yang tidak berasal dari satu aksi di aplikasi, dan pembersihan yang sudah lama */
export const syncNotificationsService = async (now = new Date()): Promise<void> => {
  await createPromoEndingNotifications(wibDate(new Date(now.getTime() + DAY_MS)));
  await createFeedbackNotifications();
  await deleteNotificationsBefore(new Date(now.getTime() - KEEP_DAYS * DAY_MS));
};
