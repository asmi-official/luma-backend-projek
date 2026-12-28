import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  confirmSalesOrderService,
  createSalesOrdersService,
  getBuyerOrderService,
  getBuyerOrdersService,
  getBuyerSuppliersService,
  getSalesOrderService,
  getSalesOrdersService,
  rejectSalesOrderService,
} from './service';
import type { SalesOrderListQuery } from './types';

const pagination = (req: Request) => parsePagination(req.query as Record<string, unknown>);

export const createSalesOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createSalesOrdersService(req.body, req.user!), 'Pesanan terkirim ke supplier');
  } catch (err) {
    handleError(err, res);
  }
};

export const getBuyerOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = pagination(req);
    const { rows, count } = await getBuyerOrdersService(req.user!, req.query as SalesOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil pesanan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getBuyerOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getBuyerOrderService(req.params['id'] as string, req.user!), 'Berhasil mengambil pesanan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getBuyerSuppliers = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getBuyerSuppliersService(req.user!), 'Berhasil mengambil supplier langganan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getSalesOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = pagination(req);
    const { rows, count } = await getSalesOrdersService(req.user!, req.query as SalesOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil Sales Order');
  } catch (err) {
    handleError(err, res);
  }
};

export const getSalesOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSalesOrderService(req.params['id'] as string, req.user!), 'Berhasil mengambil Sales Order');
  } catch (err) {
    handleError(err, res);
  }
};

export const confirmSalesOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await confirmSalesOrderService(req.params['id'] as string, req.user!), 'Sales Order diterima');
  } catch (err) {
    handleError(err, res);
  }
};

export const rejectSalesOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await rejectSalesOrderService(req.params['id'] as string, req.body, req.user!), 'Sales Order ditolak');
  } catch (err) {
    handleError(err, res);
  }
};
