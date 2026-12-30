import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { markOriginalService, resendDeliveryNoteService } from './courier';
import { acceptReceiptService, receiveDeliveryOrderService, rejectReceiptService } from './receipt';
import { cancelDeliveryOrderService, createDeliveryOrderService, getDeliveryNoteService, getDeliveryOrdersService } from './service';
import type { DeliveryListQuery } from './types';

const ids = ({ params }: Request): [string, string] => [params['id'] as string, params['deliveryId'] as string];

export const getDeliveryOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getDeliveryOrdersService(req.user!, req.query as DeliveryListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil DO');
  } catch (err) {
    handleError(err, res);
  }
};

export const createDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createDeliveryOrderService(req.params['id'] as string, req.body, req.user!), 'DO dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const getDeliveryNote = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getDeliveryNoteService(...ids(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await receiveDeliveryOrderService(...ids(req), req.body, req.file, req.user!), 'DO selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelDeliveryOrderService(...ids(req), req.body, req.user!), 'DO dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};

export const acceptReceipt = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await acceptReceiptService(...ids(req), req.body, req.user!), 'DO selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const rejectReceipt = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await rejectReceiptService(...ids(req), req.body, req.user!), 'Customer diminta mengunggah foto baru');
  } catch (err) {
    handleError(err, res);
  }
};

export const markOriginal = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await markOriginalService(...ids(req), req.body, req.user!), 'Dokumen asli disimpan');
  } catch (err) {
    handleError(err, res);
  }
};

export const resendNote = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await resendDeliveryNoteService(...ids(req), req.user!), 'Surat jalan dikirim ke WhatsApp customer');
  } catch (err) {
    handleError(err, res);
  }
};
