import type { Request, Response } from 'express';
import { getPriceOverlapService, type OverlapQuery } from './overlap';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { respond, sendPdf } from '../../utils/respond';
import { approvePublicAgreementService, getPublicAgreementFileService, getPublicAgreementService, requestAgreementChangeService } from './public';
import { createAgreementService, getCurrentPricesService, getAgreementFileService, getAgreementService, resendAgreementService, reviseAgreementService, stopAgreementService } from './service';

const idOf = (req: Request) => req.params['id'] as string;
type Handler = (req: Request, res: Response) => Promise<void>;

const reply = (run: (req: Request) => Promise<unknown>, message: string): Handler => (req, res) => respond(res, () => run(req), (result) => sendSuccess(res, result, message));

export const getAgreedPrices = reply((req) => getCurrentPricesService(req.user!, req.query), 'Berhasil mengambil harga kesepakatan');
export const getAgreement = reply((req) => getAgreementService(idOf(req), req.user!), 'Berhasil mengambil kesepakatan');
export const createAgreement: Handler = (req, res) => respond(res, () => createAgreementService(req.body, req.file, req.user!), (result) => sendCreated(res, result, 'Kesepakatan tersimpan'));
export const reviseAgreement = reply((req) => reviseAgreementService(idOf(req), req.body, req.file, req.user!), 'Kesepakatan tersimpan');
export const stopAgreement = reply((req) => stopAgreementService(idOf(req), req.body, req.user!), 'Kesepakatan dihentikan');
export const resendAgreement = reply((req) => resendAgreementService(idOf(req), req.user!), 'Kesepakatan terkirim ke supplier');
export const getAgreementFile: Handler = (req, res) => respond(res, () => getAgreementFileService(idOf(req), req.user!), sendPdf(res));

export const getPublicAgreement = reply((req) => getPublicAgreementService(idOf(req)), 'Berhasil mengambil kesepakatan');
export const approvePublicAgreement = reply((req) => approvePublicAgreementService(idOf(req), req.body), 'Kesepakatan disetujui');
export const requestAgreementChange = reply((req) => requestAgreementChangeService(idOf(req), req.body), 'Permintaan perubahan terkirim');
export const getPublicAgreementFile: Handler = (req, res) => respond(res, () => getPublicAgreementFileService(idOf(req)), sendPdf(res));

export const getPriceOverlap = (req: Request, res: Response): Promise<void> => respond(res, () => getPriceOverlapService(req.user!, req.query as OverlapQuery), (result) => sendSuccess(res, result, 'Berhasil mengecek harga sepakat'));
