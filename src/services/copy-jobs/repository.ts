import { Op, Transaction } from 'sequelize';
import Notification, { type NotificationAttributes } from '../notifications/model';
import type { CopyProgress } from './types';

const RUNNING = { type: { [Op.in]: ['PRODUCT_COPY_RUNNING', 'CATEGORY_COPY_RUNNING'] } };

export const findRunningCopies = (owner_id: string, t: Transaction) =>
  Notification.findAll({ attributes: ['id', 'type', 'details'], where: { owner_id, ...RUNNING }, transaction: t });

export const findCopiesStartedBefore = (date: Date) =>
  Notification.findAll({ attributes: ['id', 'type'], where: { ...RUNNING, created_at: { [Op.lt]: date } } });

export const findCopyById = (id: string, owner_id: string, user_id: string, t: Transaction) =>
  Notification.findOne({ where: { id, owner_id, user_id, type: { [Op.like]: '%\\_COPY\\_%' } }, transaction: t });

/** Di luar transaksi salinannya, supaya persennya terlihat sebelum salinannya selesai */
export const saveCopyProgress = (id: string, details: CopyProgress) => Notification.update({ details }, { where: { id, ...RUNNING } });

/** Mengganti kabar "sedang disalin" dengan hasilnya. false = salinannya sudah dianggap terputus */
export const finishCopy = async (
  id: string,
  result: Pick<NotificationAttributes, 'type' | 'title' | 'message' | 'details'>,
  t?: Transaction
): Promise<boolean> => {
  const [updated] = await Notification.update({ ...result, read_by: [], created_at: new Date() }, { where: { id, ...RUNNING }, transaction: t });
  return updated > 0;
};
