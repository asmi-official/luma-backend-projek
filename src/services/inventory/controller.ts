import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createInventoryService,
  getAllInventoriesService,
  getInventoryByIdService,
  updateInventoryService,
  deleteInventoryService,
} from './service';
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
const INVENTORY_FILTERABLE_KEYS = [
  'id',
  'company_id',
  'product_id',
  'ingredient_id',
  'sale_id',
  'type_of_adjustment',
  'stock',
  'reason',
  'status_document',
  'user_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

const buildInventoryQueryOptions = (req: Request) => {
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
    // start_date/end_date (opsional) membatasi created_at; menimpa filter created_at kalau keduanya dikirim
    where: {
      ...buildWhereFromFilters(filters, INVENTORY_FILTERABLE_KEYS),
      ...buildDateRangeWhere(start_date, end_date),
    },
    order: buildOrderFromSort(sortCondition, INVENTORY_FILTERABLE_KEYS),
  };
};

export const createInventory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createInventoryService(req.body, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Penyesuaian stok berhasil dicatat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllInventories = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildInventoryQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const {
      rows,
      count,
      count_document_draft,
      count_document_selesai,
      count_product,
    } = await getAllInventoriesService(
      { user_id, role },
      where,
      order,
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data inventory', {
      count_document_draft,
      count_document_selesai,
      count_product,
    });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getInventoryById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getInventoryByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail inventory');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateInventory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateInventoryService(
      req.params['id'] as string,
      req.body,
      { user_id, role, email },
      t
    );

    await t.commit();
    sendSuccess(res, result, 'Data inventory berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteInventory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteInventoryService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Data inventory berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
