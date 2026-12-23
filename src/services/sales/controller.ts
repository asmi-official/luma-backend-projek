import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { createSaleService, getAllSalesService } from './service';
import { sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  parseFilterQuery,
  parseSortQuery,
  buildWhereFromFilters,
  buildOrderFromSort,
  buildDateRangeWhere,
} from '../../utils/query-filter';

const SALE_FILTERABLE_KEYS = [
  'id',
  'sale_number',
  'company_id',
  'cashier_name',
  'payment_method',
  'total',
  'status',
  'user_id',
  'created_at',
] as const;

export const createSale = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await createSaleService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Transaksi berhasil dicatat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllSales = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { filter, sort, order, search, start_date, end_date } = req.query as Record<string, string | undefined>;
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);

    const { rows, count, total_sales } = await getAllSalesService(
      { user_id, role },
      {
        ...buildWhereFromFilters(parseFilterQuery(filter), SALE_FILTERABLE_KEYS),
        ...buildDateRangeWhere(start_date, end_date),
      },
      buildOrderFromSort(parseSortQuery(sort, order), SALE_FILTERABLE_KEYS),
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data transaksi', { total_sales });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
