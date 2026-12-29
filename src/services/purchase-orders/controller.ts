import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { cancelPurchaseOrderService, closePurchaseOrderService, payPurchaseOrderService } from './payment';
import { receiveGoodsService } from './receipt';
import {
  createPurchaseOrderService,
  getMaterialsService,
  getPurchaseOrderNoteService,
  getPurchaseOrderService,
  getPurchaseOrdersService,
  resendPurchaseOrderService,
} from './service';
import type { MaterialQuery, PurchaseOrderListQuery } from './types';

const idOf = (req: Request) => req.params['id'] as string;

export const getPurchaseOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getPurchaseOrdersService(req.user!, req.query as PurchaseOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil Purchase Order');
  } catch (err) {
    handleError(err, res);
  }
};

export const getMaterials = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getMaterialsService(req.user!, req.query as MaterialQuery), 'Berhasil mengambil bahan');
  } catch (err) {
    handleError(err, res);
  }
};

export const createPurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createPurchaseOrderService(req.body, req.user!), 'Purchase Order terbit');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getPurchaseOrderService(idOf(req), req.user!), 'Berhasil mengambil Purchase Order');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPurchaseOrderNote = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getPurchaseOrderNoteService(idOf(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const resendPurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await resendPurchaseOrderService(idOf(req), req.user!), 'Purchase Order terkirim');
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveGoods = async (req: Request, res: Response): Promise<void> => {
  try {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const photos = { photo: files['photo']?.[0], reject_photo: files['reject_photo']?.[0] };
    sendCreated(res, await receiveGoodsService(idOf(req), req.body, photos, req.user!), 'Kedatangan barang tercatat');
  } catch (err) {
    handleError(err, res);
  }
};

export const payPurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await payPurchaseOrderService(idOf(req), req.body, req.file, req.user!), 'Purchase Order lunas');
  } catch (err) {
    handleError(err, res);
  }
};

export const closePurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await closePurchaseOrderService(idOf(req), req.body, req.file, req.user!), 'Sisa barang ditutup');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelPurchaseOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelPurchaseOrderService(idOf(req), req.body, req.file, req.user!), 'Purchase Order dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};
