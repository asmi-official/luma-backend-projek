import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getShopService } from './service';

export const getShop = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getShopService(req.params['id'] as string), 'Berhasil mengambil toko');
  } catch (err) {
    handleError(err, res);
  }
};
