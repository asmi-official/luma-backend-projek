import type { Request, Response } from 'express';
import { parsePagination, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { respond } from '../../utils/respond';
import { getCustomerCreditService } from '../customer-credits/service';
import { getCustomerService, getCustomersService, getPayableService, getPayablesService, getReceivablesService, saveCustomerCreditService, type DebtQuery } from './service';

type DebtList = typeof getReceivablesService;

/** `summary` = total semua tagihan yang cocok, bukan hanya halaman ini */
const listDebts = (load: DebtList, message: string) => async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count, summary } = await load(req.user!, req.query as DebtQuery, page, limit);
    sendSuccess(res, { summary, rows, pagination: { page, limit, total: count, total_pages: Math.ceil(count / limit) } }, message);
  } catch (err) {
    handleError(err, res);
  }
};

export const getReceivables = listDebts(getReceivablesService, 'Berhasil mengambil piutang');
export const getPayables = listDebts(getPayablesService, 'Berhasil mengambil hutang');

export const getPayable = (req: Request, res: Response): Promise<void> =>
  respond(res, () => getPayableService(req.params['id'] as string, req.user!), (payable) => sendSuccess(res, payable, 'Berhasil mengambil hutang'));

export const getCustomers = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getCustomersService(req.user!, req.query as DebtQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil customer');
  } catch (err) {
    handleError(err, res);
  }
};

export const getCustomer = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getCustomerService(req.params['phone'] as string, req.user!), 'Berhasil mengambil customer');
  } catch (err) {
    handleError(err, res);
  }
};

export const getCustomerCredit = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getCustomerCreditService(req.params['phone'], req.user!), 'Berhasil mengambil batas hutang');
  } catch (err) {
    handleError(err, res);
  }
};

export const saveCustomerCredit = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await saveCustomerCreditService(req.params['phone'] as string, req.body, req.user!), 'Batas hutang tersimpan');
  } catch (err) {
    handleError(err, res);
  }
};
