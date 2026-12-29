import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getSalesInvoiceService, paySalesInvoiceService, sendTransferProofService } from './public-invoice';

export const getSalesInvoice = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSalesInvoiceService(req.params['id'] as string), 'Berhasil mengambil tagihan');
  } catch (err) {
    handleError(err, res);
  }
};

export const paySalesInvoice = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await paySalesInvoiceService(req.params['id'] as string, req.body), 'Silakan bayar');
  } catch (err) {
    handleError(err, res);
  }
};

export const sendTransferProof = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await sendTransferProofService(req.params['id'] as string, req.file), 'Bukti transfer terkirim');
  } catch (err) {
    handleError(err, res);
  }
};
