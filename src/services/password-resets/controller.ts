import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { requestCodeService, resetPasswordService, verifyCodeService } from './service';

export const requestCode = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await requestCodeService(req.body), 'Kode sudah dikirim ke email Anda');
  } catch (err) {
    handleError(err, res);
  }
};

export const verifyCode = async (req: Request, res: Response): Promise<void> => {
  try {
    await verifyCodeService(req.body);
    sendSuccess(res, null, 'Kode benar');
  } catch (err) {
    handleError(err, res);
  }
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    await resetPasswordService(req.body);
    sendSuccess(res, null, 'Password berhasil diganti');
  } catch (err) {
    handleError(err, res);
  }
};
