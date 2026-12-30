import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { approvePublicCreditService, getPublicCreditFileService, getPublicCreditService, requestCreditChangeService } from './public';

const idOf = (req: Request) => req.params['id'] as string;

export const getCustomerCredit = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicCreditService(idOf(req)), (result) => sendSuccess(res, result, 'Berhasil mengambil credit note'));

export const getCustomerCreditFile = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicCreditFileService(idOf(req)), sendPdf(res));

export const approveCustomerCredit = (req: Request, res: Response): Promise<void> => respond(res, () => approvePublicCreditService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Credit note disetujui'));

export const requestCustomerCreditChange = (req: Request, res: Response): Promise<void> => respond(res, () => requestCreditChangeService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Permintaan perubahan terkirim'));
