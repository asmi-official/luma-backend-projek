import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { getPromoMaterialsService } from './goods';
import { previewOrderPromosService } from './use';
import { allowTradePromoService, createTradePromoService, getTradePromoFileService, getTradePromoService, getTradePromosService, resendTradePromoService, reviseTradePromoService, stopTradePromoService } from './service';

const idOf = (req: Request) => req.params['id'] as string;

export const getTradePromos = (req: Request, res: Response): Promise<void> => {
  const paging = parsePagination(req.query as Record<string, unknown>);
  return respond(res, () => getTradePromosService(req.user!, req.query, paging.page, paging.limit), ({ rows, count }) => sendPaginated(res, rows, count, paging, 'Berhasil mengambil data promo'));
};

export const getPromoMaterials = (req: Request, res: Response): Promise<void> => respond(res, () => getPromoMaterialsService(req.user!, req.query), (result) => sendSuccess(res, result, 'Berhasil mengambil bahan'));

export const getTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => getTradePromoService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Berhasil mengambil promo'));

export const createTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => createTradePromoService(req.body, req.user!), (result) => sendCreated(res, result, 'Promo tersimpan'));

export const reviseTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => reviseTradePromoService(idOf(req), req.body, req.user!), (result) => sendSuccess(res, result, 'Promo tersimpan'));

export const allowTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => allowTradePromoService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Promo diizinkan'));

export const stopTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => stopTradePromoService(idOf(req), req.body, req.user!), (result) => sendSuccess(res, result, 'Promo dihentikan'));

export const resendTradePromo = (req: Request, res: Response): Promise<void> => respond(res, () => resendTradePromoService(idOf(req), req.user!), (result) => sendSuccess(res, result, 'Surat Promo terkirim ke supplier'));

const sendFile = (kind: 'letter' | 'report') => (req: Request, res: Response): Promise<void> =>
  respond(res, () => getTradePromoFileService(idOf(req), req.user!, kind), sendPdf(res));

export const getTradePromoLetter = sendFile('letter');
export const getTradePromoReport = sendFile('report');

export const previewOrderPromos = (req: Request, res: Response): Promise<void> => respond(res, () => previewOrderPromosService(req.body, req.user!), (result) => sendSuccess(res, result, 'Berhasil mengambil promo yang cocok'));
