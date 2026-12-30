import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { getCostChoicesService, getPriceChoicesService } from './choices';
import { acceptRepaymentService, rejectRepaymentService } from './payments';
import { cancelDebitNoteService, createDebitNoteService, getDebitNoteFileService, getDebitNoteProofService, getDebitNoteService, getDebitNotesService, resendDebitNoteService, reviseDebitNoteService } from './service';

const idOf = (req: Request) => req.params['id'] as string;
const paymentIdOf = (req: Request) => req.params['paymentId'] as string;

export const getDebitNotes = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  return respond(res, () => getDebitNotesService(req.user!, req.query, paging.page, paging.limit), ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil data debit note'));
};

export const getDebitNote = (req: Request, res: Response): Promise<void> => respond(res, () => getDebitNoteService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Berhasil mengambil debit note'));

export const getPriceChoices = (req: Request, res: Response): Promise<void> => respond(res, () => getPriceChoicesService(req.user!, req.query), (result) => sendSuccess(res, result, 'Berhasil mengambil PO yang bisa ditagih'));

export const getCostChoices = (req: Request, res: Response): Promise<void> => respond(res, () => getCostChoicesService(req.user!, req.query), (result) => sendSuccess(res, result, 'Berhasil mengambil PO dan pengeluaran'));

export const createDebitNote = (req: Request, res: Response): Promise<void> => respond(res, () => createDebitNoteService(req.body, req.file, req.user!), (result) => sendCreated(res, result, 'Debit note terkirim ke supplier'));

export const reviseDebitNote = (req: Request, res: Response): Promise<void> => respond(res, () => reviseDebitNoteService(idOf(req), req.body, req.file, req.user!), (result) => sendSuccess(res, result, 'Debit note terkirim ulang ke supplier'));

export const cancelDebitNote = (req: Request, res: Response): Promise<void> => respond(res, () => cancelDebitNoteService(idOf(req), req.body, req.user!), (result) => sendSuccess(res, result, 'Debit note dibatalkan'));

export const resendDebitNote = (req: Request, res: Response): Promise<void> => respond(res, () => resendDebitNoteService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Debit note terkirim ke supplier'));

export const getDebitNoteFile = (req: Request, res: Response): Promise<void> => respond(res, () => getDebitNoteFileService(idOf(req), req.user!), sendPdf(res));

export const getDebitNoteProof = (req: Request, res: Response): Promise<void> => respond(res, () => getDebitNoteProofService(idOf(req), req.params['usageId'] as string, req.user!), sendPdf(res));

export const acceptRepayment = (req: Request, res: Response): Promise<void> =>
  respond(res, () => acceptRepaymentService(idOf(req), paymentIdOf(req), req.body, req.file, req.user!), (result) => sendSuccess(res, result, result.status === 'paid' ? 'Debit note lunas' : 'Penggantian dicatat, sisanya ditagih lagi'));

export const rejectRepayment = (req: Request, res: Response): Promise<void> =>
  respond(res, () => rejectRepaymentService(idOf(req), paymentIdOf(req), req.body, req.user!), (result) => sendSuccess(res, result, 'Supplier dikabari untuk mengirim lagi'));
