import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createScheduleService,
  getAllSchedulesService,
  getScheduleByIdService,
  updateScheduleService,
  setScheduleActiveService,
  deleteScheduleService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

// owner_id sengaja tidak ikut: selalu di-resolve dari token, bukan dari query
const SCHEDULE_FILTERABLE_KEYS = [
  'id',
  'name',
  'brief_id',
  'category_id',
  'repeat_type',
  'require_approval',
  'is_active',
  'start_date',
  'end_date',
  'created_at',
  'updated_at',
] as const;

const buildScheduleQueryOptions = (req: Request) => {
  const { filter, sort, order: orderDirection } = req.query as { filter?: string; sort?: string; order?: string };
  return {
    where: buildWhereFromFilters(parseFilterQuery(filter), SCHEDULE_FILTERABLE_KEYS),
    order: buildOrderFromSort(parseSortQuery(sort, orderDirection), SCHEDULE_FILTERABLE_KEYS),
  };
};

// konten untuk jadwal dibuat worker perencana sebelum jam tayang, lalu diposting worker penerbit
export const createSchedule = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createScheduleService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Jadwal tayang berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllSchedules = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildScheduleQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const { rows, count } = await getAllSchedulesService({ user_id, role }, where, order, page, limit, t, search);

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil jadwal tayang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getScheduleById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getScheduleByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail jadwal');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateSchedule = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateScheduleService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Jadwal tayang berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const setScheduleActive = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;
    const isActive = (req.body ?? {}).is_active === true;

    const result = await setScheduleActiveService(req.params['id'] as string, isActive, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, isActive ? 'Jadwal diaktifkan' : 'Jadwal dihentikan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteSchedule = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteScheduleService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Jadwal tayang berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
