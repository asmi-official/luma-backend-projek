import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { createCustomerOrderService, getCustomerOrderService } from './service';

export const createCustomerOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createCustomerOrderService(req.body), 'Pesanan dibuat, silakan bayar');
  } catch (err) {
    handleError(err, res);
  }
};

export const getCustomerOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getCustomerOrderService(req.params['id'] as string), 'Berhasil mengambil pesanan');
  } catch (err) {
    handleError(err, res);
  }
};
