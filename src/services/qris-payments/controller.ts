import type { Request, Response } from 'express';
import { cancelQrisPaymentService, createQrisPaymentService, getQrisPaymentStatusService } from './service';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

export const createQrisPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createQrisPaymentService(req.body?.amount, req.user!), 'QRIS berhasil dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const getQrisPaymentStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await getQrisPaymentStatusService(req.params['order_id'] as string, req.user!);
    sendSuccess(res, result, 'Berhasil mengambil status pembayaran');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelQrisPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await cancelQrisPaymentService(req.params['order_id'] as string, req.user!);
    sendSuccess(res, result, result.status === 'paid' ? 'Pelanggan sudah membayar' : 'Status QRIS diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};
