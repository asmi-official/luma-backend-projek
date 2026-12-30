import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  checkPaymentService,
  createTransactionService,
  getAllTransactionsService,
  getCustomerOrdersService,
  getTransactionByIdService,
  getTransactionMaterialsService,
  midtransCallbackService,
  refundTransactionService,
  sendReceiptService,
  setOrderDeliveredService,
} from './service';
import type { CustomerOrderListQuery } from './types';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  buildDateRangeWhere,
  buildOrderFromSort,
  buildWhereFromFilters,
  parseFilterQuery,
  parseSortQuery,
} from '../../utils/query-filter';

const FILTERABLE_KEYS = ['id', 'transaction_no', 'status', 'total', 'company_id', 'user_id', 'paid_at', 'created_at'] as const;

export const createTransaction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createTransactionService(req.body, req.user!), 'Transaksi berhasil dicatat');
  } catch (err) {
    handleError(err, res);
  }
};

export const getAllTransactions = async (req: Request, res: Response): Promise<void> => {
  try {
    const { filter, sort, order, start_date, end_date, search, payment_method, source } = req.query as Record<string, string | undefined>;
    const where = {
      ...buildWhereFromFilters(parseFilterQuery(filter), FILTERABLE_KEYS),
      ...buildDateRangeWhere(start_date, end_date),
    };
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);

    const { rows, count, summary } = await sequelize.transaction((t) =>
      getAllTransactionsService(
        req.user!, where, buildOrderFromSort(parseSortQuery(sort, order), FILTERABLE_KEYS), page, limit, { search, payment_method, source }, t
      )
    );
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data transaksi', summary);
  } catch (err) {
    handleError(err, res);
  }
};

export const getCustomerOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getCustomerOrdersService(req.user!, req.query as CustomerOrderListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil pesanan pelanggan');
  } catch (err) {
    handleError(err, res);
  }
};

export const setOrderDelivered = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await setOrderDeliveredService(req.params['id'] as string, req.body, req.user!), 'Status pesanan diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};

export const getTransactionById = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getTransactionByIdService(req.params['id'] as string, req.user!), 'Berhasil mengambil detail transaksi');
  } catch (err) {
    handleError(err, res);
  }
};

export const getTransactionMaterials = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getTransactionMaterialsService(req.params['id'] as string, req.user!), 'Berhasil mengambil bahan yang terpakai');
  } catch (err) {
    handleError(err, res);
  }
};

export const sendReceipt = async (req: Request, res: Response): Promise<void> => {
  try {
    await sendReceiptService(req.params['id'] as string, req.body, req.user!);
    sendSuccess(res, null, 'Struk terkirim ke WhatsApp pembeli');
  } catch (err) {
    handleError(err, res);
  }
};

export const checkPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await checkPaymentService(req.params['id'] as string, req.user!), 'Status pembayaran diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};

export const midtransCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    await midtransCallbackService(req.params['id'] as string);
    sendSuccess(res, null, 'Callback diterima');
  } catch (err) {
    // Midtrans mengirim ulang kalau balasannya bukan 2xx
    handleError(err, res);
  }
};

export const cancelPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    const transaction = await checkPaymentService(req.params['id'] as string, req.user!, { cancel: true });
    sendSuccess(res, transaction, transaction.status === 'paid' ? 'Pelanggan sudah membayar' : 'Status pembayaran diperbarui');
  } catch (err) {
    handleError(err, res);
  }
};

export const refundTransaction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await refundTransactionService(req.params['id'] as string, req.body, req.user!), 'Transaksi berhasil dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};
