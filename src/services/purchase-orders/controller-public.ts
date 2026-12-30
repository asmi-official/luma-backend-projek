import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { approveSupplierOrderService, getSupplierBonusReportService, getSupplierOrderFileService, getSupplierOrderService, requestChangeService } from './approval';

const idOf = (req: Request) => req.params['id'] as string;

export const getSupplierOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSupplierOrderService(idOf(req)), 'Berhasil mengambil Purchase Order');
  } catch (err) {
    handleError(err, res);
  }
};

const sendFile = (read: typeof getSupplierOrderFileService) => async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await read(idOf(req));
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const getSupplierOrderFile = sendFile(getSupplierOrderFileService);
export const getSupplierBonusReport = sendFile(getSupplierBonusReportService);

export const approveSupplierOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await approveSupplierOrderService(idOf(req), req.body), 'Purchase Order disetujui');
  } catch (err) {
    handleError(err, res);
  }
};

export const requestChange = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await requestChangeService(idOf(req), req.body), 'Permintaan perubahan terkirim');
  } catch (err) {
    handleError(err, res);
  }
};
