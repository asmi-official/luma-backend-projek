import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createProductService,
  getAllProductsService,
  getProductDetailService,
  getProductRecipeService,
  updateProductService,
  deleteProductService,
} from './service';
import { applyAutoCostsService, getCostSuggestionsService } from './auto-costs';
import { startProductCopyService } from './copy';
import { sendStartedCopy } from '../copy-jobs/controller';
import { getProductSalesAnalyticsService } from './sales-analytics';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

const PRODUCT_FILTERABLE_KEYS = [
  'id',
  'sku',
  'name',
  'category',
  'category_id',
  'unit',
  'cost_price',
  'sell_price',
  'stock',
  'made_to_order',
  'bulk_price',
  'pack_price',
  'min_order',
  'lead_time_days',
  'description',
  'active',
  'user_id',
  'owner_id',
  'company_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

const buildProductQueryOptions = (req: Request) => {
  const { filter, sort, order: orderDirection } = req.query as { filter?: string; sort?: string; order?: string };
  const filters = parseFilterQuery(filter);
  const sortCondition = parseSortQuery(sort, orderDirection);

  return {
    where: buildWhereFromFilters(filters, PRODUCT_FILTERABLE_KEYS),
    order: buildOrderFromSort(sortCondition, PRODUCT_FILTERABLE_KEYS),
  };
};

export const createProduct = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await createProductService(
      req.body,
      req.user!,
      t,
      req.file
    );

    await t.commit();
    sendCreated(res, result, 'Produk berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const copyProducts = (req: Request, res: Response): Promise<void> =>
  sendStartedCopy(res, 'Produk', (t) => startProductCopyService(req.body, req.user!, t));

export const getAllProducts = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { where, order } = buildProductQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const { rows, count, total_active, total_inactive } = await getAllProductsService(
      req.user!,
      where,
      order,
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data produk', {
      total_active,
      total_inactive,
    });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getProductById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getProductDetailService(
      req.params['id'] as string,
      req.user!,
      t
    );

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail produk');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getProductRecipe = async (req: Request, res: Response): Promise<void> => {
  try {
    const recipe = await sequelize.transaction((t) => getProductRecipeService(req.params['id'] as string, req.user!, t));
    sendSuccess(res, recipe, 'Berhasil mengambil bahan produk');
  } catch (err) {
    handleError(err, res);
  }
};

export const getCostSuggestions = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getCostSuggestionsService(req.user!, req.query['company_id']), 'Berhasil menghitung modal produk');
  } catch (err) {
    handleError(err, res);
  }
};

export const applyAutoCosts = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await applyAutoCostsService(req.body ?? {}, req.user!), 'Modal produk sekarang dihitung otomatis');
  } catch (err) {
    handleError(err, res);
  }
};

export const getProductSalesAnalytics = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getProductSalesAnalyticsService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil analitik penjualan produk');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateProduct = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await updateProductService(
      req.params['id'] as string,
      req.body,
      req.user!,
      t,
      req.file
    );

    await t.commit();
    sendSuccess(res, result, 'Produk berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteProduct = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    await deleteProductService(
      req.params['id'] as string,
      req.user!,
      t
    );

    await t.commit();
    sendSuccess(res, null, 'Produk berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
