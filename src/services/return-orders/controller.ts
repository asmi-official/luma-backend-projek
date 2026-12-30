import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { createReturnOrderService, getRevisableGoodsService, reviseReturnOrderService } from './create';
import { cancelReturnOrderService, refundReturnService, sendReplacementService } from './finish';
import { readOwnReturn } from './lock';
import { getReturnFile, recordApproval, resendDocument } from './seller-approval';
import { getReturnOrderService, getReturnOrdersService } from './service';
import { getReturnableDeliveriesService, getUnsentOrdersService } from './source';
import type { ReturnOrderListQuery } from './types';

const idOf = (req: Request) => req.params['id'] as string;
const pagination = (req: Request) => parsePagination(req.query as Record<string, unknown>);

export const getReturnOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = pagination(req);
    const { rows, count } = await getReturnOrdersService(req.user!, req.query as ReturnOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const getReturnableDeliveries = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = pagination(req);
    const { rows, count } = await getReturnableDeliveriesService(req.user!, req.query as ReturnOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil DO');
  } catch (err) {
    handleError(err, res);
  }
};

export const getUnsentOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = pagination(req);
    const { rows, count } = await getUnsentOrdersService(req.user!, req.query as ReturnOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil Sales Order');
  } catch (err) {
    handleError(err, res);
  }
};

export const getReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getReturnOrderService(idOf(req), req.user!), 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const createReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createReturnOrderService(req.body, req.file, req.user!), 'Usulan return terkirim');
  } catch (err) {
    handleError(err, res);
  }
};

export const sendReplacement = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await sendReplacementService(idOf(req), req.body, req.user!), 'DO pengganti dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const refundReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await refundReturnService(idOf(req), req.file, req.user!), 'Return selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelReturnOrderService(idOf(req), req.body, req.user!), 'Return dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};

export const reviseReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await reviseReturnOrderService(idOf(req), req.body, req.user!), 'Usulan diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};

export const recordReturnOrderApproval = async (req: Request, res: Response): Promise<void> => {
  try {
    await recordApproval(readOwnReturn, idOf(req), req.body, req.file, req.user!);
    sendSuccess(res, await getReturnOrderService(idOf(req), req.user!), 'Return resmi');
  } catch (err) {
    handleError(err, res);
  }
};

export const sendReturnOrderDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    await resendDocument(readOwnReturn, idOf(req), req.user!);
    sendSuccess(res, await getReturnOrderService(idOf(req), req.user!), 'Dokumen terkirim ke WhatsApp');
  } catch (err) {
    handleError(err, res);
  }
};

export const getReturnOrderFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getReturnFile(readOwnReturn, idOf(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const getReturnOrderGoods = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getRevisableGoodsService(idOf(req), req.user!), 'Berhasil mengambil barang');
  } catch (err) {
    handleError(err, res);
  }
};
