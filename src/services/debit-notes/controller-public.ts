import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { approvePublicNoteService, getPublicNoteFileService, getPublicNoteService, getPublicProofService, requestNoteChangeService, sendRepaymentService } from './public';

const idOf = (req: Request) => req.params['id'] as string;

export const getSupplierNote = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicNoteService(idOf(req)), (result) => sendSuccess(res, result, 'Berhasil mengambil debit note'));

export const getSupplierNoteFile = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicNoteFileService(idOf(req)), sendPdf(res));

export const getSupplierNoteProof = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicProofService(idOf(req), req.params['usageId'] as string), sendPdf(res));

export const approveSupplierNote = (req: Request, res: Response): Promise<void> => respond(res, () => approvePublicNoteService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Klaim disetujui'));

export const requestNoteChange = (req: Request, res: Response): Promise<void> => respond(res, () => requestNoteChangeService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Permintaan perubahan terkirim'));

export const sendRepayment = (req: Request, res: Response): Promise<void> => respond(res, () => sendRepaymentService(idOf(req), req.body, req.file), (result) => sendSuccess(res, result, 'Terkirim, tinggal menunggu dicek'));
