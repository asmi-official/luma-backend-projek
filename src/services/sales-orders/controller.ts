import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  cancelSalesOrderService,
  confirmSalesOrderService,
  createAdminSalesOrderService,
  createSalesOrdersService,
  getBuyerOrderService,
  getBuyerOrdersService,
  getBuyerSuppliersService,
  getInvoiceFileService,
  getSalesOrderService,
  getSalesOrdersService,
  rejectSalesOrderService,
  resendInvoiceService,
} from './service';
import { refundExcessService } from './refund';
import { acceptTransferService, rejectTransferService } from './transfer';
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

export const createAdminSalesOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createAdminSalesOrderService(req.body, req.user!), 'Sales Order dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelSalesOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelSalesOrderService(req.params['id'] as string, req.body, req.file, req.user!), 'Sales Order dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};

export const resendInvoice = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await resendInvoiceService(req.params['id'] as string, req.user!), 'Invoice terkirim');
  } catch (err) {
    handleError(err, res);
  }
};

export const getInvoiceFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getInvoiceFileService(req.params['id'] as string, req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const acceptTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    const order = await acceptTransferService(req.params['id'] as string, req.body, req.user!);
    sendSuccess(res, order, order.paid_at ? 'Sales Order lunas' : 'Transfer dicatat, sisanya ditagih ke customer');
  } catch (err) {
    handleError(err, res);
  }
};

export const rejectTransfer = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await rejectTransferService(req.params['id'] as string, req.body, req.user!), 'Customer diminta mengirim bukti baru');
  } catch (err) {
    handleError(err, res);
  }
};

export const refundExcess = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await refundExcessService(req.params['id'] as string, req.file, req.user!), 'Kelebihan transfer sudah dikembalikan');
  } catch (err) {
    handleError(err, res);
  }
};
