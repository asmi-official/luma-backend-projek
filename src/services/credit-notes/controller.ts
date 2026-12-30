import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { getOrderChoicesService } from './choices';
import {
  allowCreditNoteService,
  cancelCreditNoteService,
  createCreditNoteService,
  getCreditNoteFileService,
  getCreditNoteService,
  getCreditNotesService,
  getCustomerBalancesService,
  recordTransferService,
  resendCreditNoteService,
  reviseCreditNoteService,
} from './service';

const idOf = (req: Request) => req.params['id'] as string;

export const getCreditNotes = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  return respond(res, () => getCreditNotesService(req.user!, req.query, paging.page, paging.limit), ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil data credit note'));
};

export const getOrderChoices = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  return respond(res, () => getOrderChoicesService(req.user!, req.query, paging.page, paging.limit), ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil SO yang bisa diberi credit note'));
};

export const getCustomerBalances = (req: Request, res: Response): Promise<void> => respond(res, () => getCustomerBalancesService(req.user!, req.query), (result) => sendSuccess(res, result, 'Berhasil mengambil saldo customer'));

export const getCreditNote = (req: Request, res: Response): Promise<void> => respond(res, () => getCreditNoteService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Berhasil mengambil credit note'));

export const createCreditNote = (req: Request, res: Response): Promise<void> =>
  respond(res, () => createCreditNoteService(req.body, req.user!), (result) => sendCreated(res, result, result.status === 'review' ? 'Credit note menunggu izin Owner' : 'Credit note terkirim ke customer'));

export const reviseCreditNote = (req: Request, res: Response): Promise<void> =>
  respond(res, () => reviseCreditNoteService(idOf(req), req.body, req.user!), (result) => sendSuccess(res, result, result.status === 'review' ? 'Credit note menunggu izin Owner' : 'Credit note terkirim ulang ke customer'));

export const allowCreditNote = (req: Request, res: Response): Promise<void> => respond(res, () => allowCreditNoteService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Credit note diizinkan dan terkirim ke customer'));

export const cancelCreditNote = (req: Request, res: Response): Promise<void> => respond(res, () => cancelCreditNoteService(idOf(req), req.body, req.user!), (result) => sendSuccess(res, result, 'Credit note dibatalkan'));

export const recordTransfer = (req: Request, res: Response): Promise<void> => respond(res, () => recordTransferService(idOf(req), req.file, req.user!), (result) => sendSuccess(res, result, 'Transfer dicatat, credit note selesai'));

export const resendCreditNote = (req: Request, res: Response): Promise<void> => respond(res, () => resendCreditNoteService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Credit note terkirim ke customer'));

export const getCreditNoteFile = (req: Request, res: Response): Promise<void> => respond(res, () => getCreditNoteFileService(idOf(req), req.user!), sendPdf(res));
