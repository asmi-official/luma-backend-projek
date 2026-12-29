import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  cancelReturnOrderService,
  createReturnOrderService,
  getReturnableDeliveriesService,
  getReturnOrderService,
  getReturnOrdersService,
  refundReturnService,
  sendReplacementService,
} from './service';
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

export const getReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getReturnOrderService(idOf(req), req.user!), 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const createReturnOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createReturnOrderService(req.body, req.file, req.user!), 'Return terbit');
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
    sendSuccess(res, await refundReturnService(idOf(req), req.body, req.file, req.user!), 'Return selesai');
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
