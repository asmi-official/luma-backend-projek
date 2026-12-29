import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { approveSalesInvoiceService, getSalesInvoiceFileService, getSalesInvoiceService, paySalesInvoiceService, requestSalesInvoiceChangeService, sendTransferProofService } from './public-invoice';

export const getSalesInvoice = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSalesInvoiceService(req.params['id'] as string), 'Berhasil mengambil tagihan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getSalesInvoiceFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getSalesInvoiceFileService(req.params['id'] as string);
    res.type('application/pdf').attachment(name).send(content);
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

export const approveSalesInvoice = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await approveSalesInvoiceService(req.params['id'] as string, req.body), 'Terima kasih, sudah disetujui');
  } catch (err) {
    handleError(err, res);
  }
};

export const requestSalesInvoiceChange = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await requestSalesInvoiceChangeService(req.params['id'] as string, req.body), 'Permintaan terkirim ke penjual');
  } catch (err) {
    handleError(err, res);
  }
};
