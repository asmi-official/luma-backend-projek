import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createIngredientService,
  deleteIngredientService,
  getAllIngredientsService,
  getIngredientByIdService,
  updateIngredientService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

const INGREDIENT_FILTERABLE_KEYS = ['id', 'name', 'unit_id', 'stock', 'created_at', 'updated_at'] as const;

export const createIngredient = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await createIngredientService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Bahan berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllIngredients = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { filter, sort, order, search } = req.query as Record<string, string | undefined>;
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);

    const { rows, count } = await getAllIngredientsService(
      { user_id, role },
      buildWhereFromFilters(parseFilterQuery(filter), INGREDIENT_FILTERABLE_KEYS),
      buildOrderFromSort(parseSortQuery(sort, order), INGREDIENT_FILTERABLE_KEYS),
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data bahan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getIngredientById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const result = await getIngredientByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail bahan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateIngredient = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const result = await updateIngredientService(
      req.params['id'] as string,
      req.body ?? {},
      { user_id, role, email },
      t
    );

    await t.commit();
    sendSuccess(res, result, 'Bahan berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteIngredient = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    await deleteIngredientService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Bahan berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
