import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getReturnFile, recordApproval, resendDocument } from '../return-orders/seller-approval';
import type { ReturnOrderListQuery } from '../return-orders/types';
import { createPurchaseReturnService, getRevisableGoodsService, revisePurchaseReturnService } from './create';
import { cancelPurchaseReturnService, receiveRefundService, receiveReplacementService } from './finish';
import { readOwnReturn } from './lock';
import { getPurchaseReturnService, getPurchaseReturnsService, getReturnableOrdersService } from './service';

const idOf = (req: Request) => req.params['id'] as string;

export const getPurchaseReturns = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getPurchaseReturnsService(req.user!, req.query as ReturnOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const getReturnableOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getReturnableOrdersService(req.user!, req.query as ReturnOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil PO');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPurchaseReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getPurchaseReturnService(idOf(req), req.user!), 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const createPurchaseReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createPurchaseReturnService(req.body, req.file, req.user!), 'Usulan return terkirim');
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveReplacement = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await receiveReplacementService(idOf(req), req.body, req.file, req.user!), 'Barang pengganti diterima, stok bertambah');
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveRefund = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await receiveRefundService(idOf(req), req.file, req.user!), 'Return selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelPurchaseReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelPurchaseReturnService(idOf(req), req.body, req.user!), 'Return dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};

export const revisePurchaseReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await revisePurchaseReturnService(idOf(req), req.body, req.user!), 'Usulan diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};

export const recordPurchaseReturnApproval = async (req: Request, res: Response): Promise<void> => {
  try {
    await recordApproval(readOwnReturn, idOf(req), req.body, req.file, req.user!);
    sendSuccess(res, await getPurchaseReturnService(idOf(req), req.user!), 'Return resmi');
  } catch (err) {
    handleError(err, res);
  }
};

export const sendPurchaseReturnDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    await resendDocument(readOwnReturn, idOf(req), req.user!);
    sendSuccess(res, await getPurchaseReturnService(idOf(req), req.user!), 'Dokumen terkirim ke WhatsApp');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPurchaseReturnFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getReturnFile(readOwnReturn, idOf(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const getPurchaseReturnGoods = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getRevisableGoodsService(idOf(req), req.user!), 'Berhasil mengambil barang');
  } catch (err) {
    handleError(err, res);
  }
};
