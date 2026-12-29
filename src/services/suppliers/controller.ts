import type { Request, Response } from 'express';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import {
  createSupplierService,
  deleteSupplierService,
  getSupplierByIdService,
  getSuppliersService,
  updateSupplierService,
} from './service';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

const run = async <T>(res: Response, work: (t: Transaction) => Promise<T>, send: (result: T) => unknown): Promise<void> => {
  try {
    send(await sequelize.transaction(work));
  } catch (err) {
    handleError(err, res);
  }
};

export const createSupplier = (req: Request, res: Response): Promise<void> =>
  run(res, (t) => createSupplierService(req.body ?? {}, req.user!, t), (result) => sendCreated(res, result, 'Supplier berhasil ditambahkan'));

export const getSuppliers = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  const { company_id, search, active } = req.query as { company_id?: string; search?: string; active?: string };
  return run(
    res,
    (t) => getSuppliersService({ company_id, search, active, ...paging }, req.user!, t),
    ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil data supplier')
  );
};

export const getSupplierById = (req: Request, res: Response): Promise<void> =>
  run(res, (t) => getSupplierByIdService(req.params['id'] as string, req.user!, t), (result) => sendSuccess(res, result, 'Berhasil mengambil detail supplier'));

export const updateSupplier = (req: Request, res: Response): Promise<void> =>
  run(res, (t) => updateSupplierService(req.params['id'] as string, req.body ?? {}, req.user!, t), (result) => sendSuccess(res, result, 'Supplier berhasil diubah'));

export const deleteSupplier = (req: Request, res: Response): Promise<void> =>
  run(res, (t) => deleteSupplierService(req.params['id'] as string, req.user!, t), () => sendSuccess(res, null, 'Supplier berhasil dihapus'));
