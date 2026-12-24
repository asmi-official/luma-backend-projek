import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { parsePagination, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getNotificationsService, readNotificationsService } from './service';

export const getNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { notifications, count, unread } = await sequelize.transaction((t) => getNotificationsService(req.user!, page, limit, t));
    sendPaginated(res, notifications, count, { page, limit }, 'Berhasil mengambil notifikasi', { count_unread: unread });
  } catch (err) {
    handleError(err, res);
  }
};

export const readNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    await sequelize.transaction((t) => readNotificationsService(req.user!, req.body?.ids, t));
    sendSuccess(res, null, 'Notifikasi ditandai sudah dibaca');
  } catch (err) {
    handleError(err, res);
  }
};
