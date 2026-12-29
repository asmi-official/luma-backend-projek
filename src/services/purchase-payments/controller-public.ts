import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { denySupplierPaymentService, getSupplierPaymentFileService, getSupplierPaymentService, receiveSupplierPaymentService } from './answer';

const idOf = (req: Request) => req.params['id'] as string;

export const getSupplierPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSupplierPaymentService(idOf(req)), 'Berhasil mengambil bukti pembayaran');
  } catch (err) {
    handleError(err, res);
  }
};

export const getSupplierPaymentFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getSupplierPaymentFileService(idOf(req));
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveSupplierPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await receiveSupplierPaymentService(idOf(req), req.body), 'Uang tercatat diterima');
  } catch (err) {
    handleError(err, res);
  }
};

export const denySupplierPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await denySupplierPaymentService(idOf(req), req.body), 'Pembeli sudah dikabari');
  } catch (err) {
    handleError(err, res);
  }
};
