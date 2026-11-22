import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createPurchaseService,
  getAllPurchasesService,
  getPurchaseByIdService,
  updatePurchaseService,
  deletePurchaseService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError, BadRequestError } from '../../utils/app-error';
import {
  parseFilterQuery,
  parseSortQuery,
  buildWhereFromFilters,
  buildOrderFromSort,
  buildDateRangeWhere,
} from '../../utils/query-filter';

// owner_id sengaja tidak ikut: selalu di-resolve dari token, bukan dari query
const PURCHASE_FILTERABLE_KEYS = [
  'id',
  'purchase_number',
  'purchase_date',
  'company_id',
  'supplier_name',
  'status',
  'total_amount',
  'user_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

// request multipart/form-data mengirim semua field sebagai string,
// jadi `items` yang berupa array perlu di-parse dari JSON dulu.
// request JSON biasa dibiarkan apa adanya
const parseBody = <T>(body: T): T => {
  const raw = body as { items?: unknown };
  if (typeof raw.items !== 'string') return body;

  try {
    return { ...body, items: JSON.parse(raw.items) };
  } catch {
    throw new BadRequestError('Validasi gagal', [
      { field: 'items', message: 'items harus berupa JSON array yang valid' },
    ]);
  }
};

const buildPurchaseQueryOptions = (req: Request) => {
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
    // start_date/end_date (opsional) membatasi purchase_date, dipakai filter periode & export
    where: {
      ...buildWhereFromFilters(filters, PURCHASE_FILTERABLE_KEYS),
      ...buildDateRangeWhere(start_date, end_date, 'purchase_date', true),
    },
    order: buildOrderFromSort(sortCondition, PURCHASE_FILTERABLE_KEYS),
  };
};

export const createPurchase = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createPurchaseService(
      parseBody(req.body),
      { user_id, role, email },
      t,
      req.file
    );

    await t.commit();
    sendCreated(res, result, 'Pembelian berhasil dicatat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllPurchases = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildPurchaseQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const {
      rows,
      count,
      count_draft,
      count_selesai,
      count_void,
      total_belanja,
    } = await getAllPurchasesService({ user_id, role }, where, order, page, limit, t, search);

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data pembelian', {
      count_draft,
      count_selesai,
      count_void,
      total_belanja,
    });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getPurchaseById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getPurchaseByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail pembelian');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updatePurchase = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updatePurchaseService(
      req.params['id'] as string,
      parseBody(req.body),
      { user_id, role, email },
      t,
      req.file
    );

    await t.commit();
    sendSuccess(res, result, 'Pembelian berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deletePurchase = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deletePurchaseService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Pembelian berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
