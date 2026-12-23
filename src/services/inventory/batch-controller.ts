import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createBatchService,
  deleteBatchService,
  getAllBatchesService,
  getBatchByIdService,
  updateBatchService,
} from './batch-service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

const BATCH_FILTERABLE_KEYS = ['id', 'company_id', 'name', 'unit_id', 'stock', 'remaining_stock', 'created_at', 'updated_at'] as const;

export const createBatch = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await createBatchService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Stok masuk berhasil dicatat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllBatches = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { filter, sort, order, search } = req.query as Record<string, string | undefined>;
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);

    const { rows, count } = await getAllBatchesService(
      { user_id, role },
      buildWhereFromFilters(parseFilterQuery(filter), BATCH_FILTERABLE_KEYS),
      buildOrderFromSort(parseSortQuery(sort, order), BATCH_FILTERABLE_KEYS),
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data stok masuk');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getBatchById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const result = await getBatchByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail stok masuk');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateBatch = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await updateBatchService(
      req.params['id'] as string,
      req.body ?? {},
      { user_id, role, email },
      t
    );

    await t.commit();
    sendSuccess(res, result, 'Stok masuk berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteBatch = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    await deleteBatchService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Stok masuk berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
