import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { getPublicationsService, retryPublicationService, cancelPublicationService, markPublishedService, deletePublicationsService } from './service';
import { getTikTokCreatorService, saveTikTokSettingsService } from './tiktok-settings';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import type { PublicationListQuery } from './types';

// kalender tayang: tanpa paginasi, dibatasi rentang tanggal (from/to)
export const getPublications = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { from, to, schedule_id, status, company_id } = req.query as PublicationListQuery;

    const result = await getPublicationsService(req.user!, { from, to, schedule_id, status, company_id }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil jadwal tayang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const retryPublication = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await retryPublicationService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Tayang dijadwalkan ulang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const cancelPublication = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await cancelPublicationService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Tayang dibatalkan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const markPublished = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await markPublishedService(req.params['id'] as string, req.body ?? {}, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Tayang ditandai sudah tayang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getTikTokCreator = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getTikTokCreatorService(req.params['id'] as string, req.user!), 'Berhasil mengambil info akun TikTok');
  } catch (err) {
    handleError(err, res);
  }
};

export const saveTikTokSettings = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await saveTikTokSettingsService(req.params['id'] as string, req.body ?? {}, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Pengaturan TikTok disimpan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// hapus satu tayang (DELETE /:id) atau beberapa sekaligus (POST /delete { ids })
export const deletePublications = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const ids = req.params['id'] ? [req.params['id']] : (req.body ?? {}).ids;

    const deleted = await deletePublicationsService(ids, req.user!, t);

    await t.commit();
    sendSuccess(res, { deleted }, `${deleted} tayang dihapus`);
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
