import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  getAssetFoldersService,
  createAssetFolderService,
  updateAssetFolderService,
  deleteAssetFolderService,
  getAssetsService,
  createAssetService,
  updateAssetService,
  deleteAssetService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import type { AssetListQuery } from './types';

// ---------- Folder ----------

export const getAssetFolders = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getAssetFoldersService(req.user!, (req.query as { company_id?: string }).company_id, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil data folder');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const createAssetFolder = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await createAssetFolderService(req.body ?? {}, req.user!, t);

    await t.commit();
    sendCreated(res, result, 'Folder berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateAssetFolder = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await updateAssetFolderService(req.params['id'] as string, req.body ?? {}, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Folder berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteAssetFolder = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    await deleteAssetFolderService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, null, 'Folder berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// ---------- Aset ----------

export const getAssets = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { folder_id, media_type, search, company_id } = req.query as AssetListQuery;

    const { rows, count } = await getAssetsService(req.user!, { folder_id, media_type, search, company_id }, page, limit, t);

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data aset');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// multipart/form-data: file di field "file", frame video (opsional) di field "thumbnail"
export const createAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[] | undefined>;

    const result = await createAssetService(req.body ?? {}, req.user!, t, files['file']?.[0], files['thumbnail']?.[0]);

    await t.commit();
    sendCreated(res, result, 'Aset berhasil diunggah');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await updateAssetService(req.params['id'] as string, req.body ?? {}, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Aset berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    await deleteAssetService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, null, 'Aset berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
