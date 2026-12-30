import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { approvePublicPromoService, getPublicPromoFileService, getPublicPromoService, requestPromoChangeService, stopPublicPromoService } from './public';

const idOf = (req: Request) => req.params['id'] as string;

export const getSupplierPromo = (req: Request, res: Response): Promise<void> => respond(res, () => getPublicPromoService(idOf(req)), (result) => sendSuccess(res, result, 'Berhasil mengambil promo'));

export const approveSupplierPromo = (req: Request, res: Response): Promise<void> => respond(res, () => approvePublicPromoService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Promo disetujui'));

export const requestPromoChange = (req: Request, res: Response): Promise<void> => respond(res, () => requestPromoChangeService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Permintaan perubahan terkirim'));

export const stopSupplierPromo = (req: Request, res: Response): Promise<void> => respond(res, () => stopPublicPromoService(idOf(req), req.body), (result) => sendSuccess(res, result, 'Promo dihentikan'));

const sendFile = (kind: 'letter' | 'report') => (req: Request, res: Response): Promise<void> =>
  respond(res, () => getPublicPromoFileService(idOf(req), kind), sendPdf(res));

export const getSupplierPromoLetter = sendFile('letter');
export const getSupplierPromoReport = sendFile('report');
