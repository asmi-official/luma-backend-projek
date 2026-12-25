import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { parsePagination, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getAudiencePostsService, getAudienceService, refreshAudienceService } from './service';

export const getAudience = async (req: Request, res: Response): Promise<void> => {
  try {
    const accounts = await sequelize.transaction((t) => getAudienceService(req.query, req.user!, t));
    sendSuccess(res, accounts, 'Audiens berhasil diambil');
  } catch (err) {
    handleError(err, res);
  }
};

export const getAudiencePosts = async (req: Request, res: Response): Promise<void> => {
  try {
    const pagination = parsePagination(req.query);
    const { rows, count } = await sequelize.transaction((t) => getAudiencePostsService(req.query, pagination, req.user!, t));
    sendPaginated(res, rows, count, pagination, 'Hasil konten berhasil diambil');
  } catch (err) {
    handleError(err, res);
  }
};

export const refreshAudience = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await refreshAudienceService(String(req.params['id']), req.user!), 'Data audiens diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};
