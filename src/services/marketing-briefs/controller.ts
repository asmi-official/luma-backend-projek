import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createBriefService,
  getAllBriefsService,
  getBriefByIdService,
  updateBriefService,
  deleteBriefService,
  createBriefAssetService,
  updateBriefAssetService,
  deleteBriefAssetService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

// owner_id sengaja tidak ikut: selalu di-resolve dari token, bukan dari query
const BRIEF_FILTERABLE_KEYS = [
  'id',
  'brand_name',
  'version',
  'is_active',
  'user_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

const buildBriefQueryOptions = (req: Request) => {
  const { filter, sort, order: orderDirection } = req.query as { filter?: string; sort?: string; order?: string };
  const filters = parseFilterQuery(filter);
  const sortCondition = parseSortQuery(sort, orderDirection);

  return {
    where: buildWhereFromFilters(filters, BRIEF_FILTERABLE_KEYS),
    order: buildOrderFromSort(sortCondition, BRIEF_FILTERABLE_KEYS),
  };
};

export const createBrief = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createBriefService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Brief berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllBriefs = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildBriefQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const { rows, count, summary } = await getAllBriefsService({ user_id, role }, where, order, page, limit, t, search);

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data brief', {
      count_total: summary.total,
      count_active: summary.active,
    });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getBriefById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getBriefByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail brief');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateBrief = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateBriefService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Brief berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteBrief = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteBriefService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Brief berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// aset: multipart/form-data, gambar di field "file"
export const createBriefAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createBriefAssetService(
      req.params['id'] as string,
      req.body ?? {},
      { user_id, role, email },
      t,
      req.file
    );

    await t.commit();
    sendCreated(res, result, 'Aset berhasil ditambahkan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateBriefAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateBriefAssetService(
      req.params['id'] as string,
      req.params['assetId'] as string,
      req.body ?? {},
      { user_id, role, email },
      t,
      req.file
    );

    await t.commit();
    sendSuccess(res, result, 'Aset berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteBriefAsset = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteBriefAssetService(req.params['id'] as string, req.params['assetId'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Aset berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
