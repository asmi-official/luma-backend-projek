import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { createFeedbackService, getAllFeedbacksService, getFeedbackByIdService } from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  parseFilterQuery,
  parseSortQuery,
  buildWhereFromFilters,
  buildOrderFromSort,
  buildDateRangeWhere,
} from '../../utils/query-filter';

// owner_id sengaja tidak ikut: selalu di-resolve dari token, bukan dari query
const FEEDBACK_FILTERABLE_KEYS = [
  'id',
  'feedback_number',
  'type',
  'title',
  'module',
  'status',
  'user_id',
  'created_at',
  'created_by',
  'updated_at',
] as const;

const buildFeedbackQueryOptions = (req: Request) => {
  const { filter, sort, order: orderDirection, start_date, end_date } = req.query as {
    filter?: string;
    sort?: string;
    order?: string;
    start_date?: string;
    end_date?: string;
  };

  const filters = parseFilterQuery(filter);
  const sortCondition = parseSortQuery(sort, orderDirection);

  return {
    // start_date/end_date (opsional, YYYY-MM-DD) membatasi tanggal laporan dibuat, dipakai filter periode
    where: {
      ...buildWhereFromFilters(filters, FEEDBACK_FILTERABLE_KEYS),
      ...buildDateRangeWhere(start_date, end_date, 'created_at'),
    },
    order: buildOrderFromSort(sortCondition, FEEDBACK_FILTERABLE_KEYS),
  };
};

export const createFeedback = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await createFeedbackService(req.body, { user_id, role, email }, t, req.file);
    await t.commit();
    sendCreated(res, result, 'Laporan berhasil dikirim');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllFeedbacks = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildFeedbackQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const { rows, count, summary } = await getAllFeedbacksService({ user_id, role }, where, order, page, limit, t, search);

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data laporan', summary);
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getFeedbackById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const result = await getFeedbackByIdService(req.params['id'] as string, { user_id, role }, t);
    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail laporan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
