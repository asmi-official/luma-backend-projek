import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { cancelShareService, getBonusReportService, getWaitingSharesService, shareBonusService } from './service';
import type { WaitingShareQuery } from './types';

const paramOf = (req: Request, name: string) => req.params[name] as string;

export const shareBonus = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await shareBonusService(paramOf(req, 'id'), req.body, req.user!), 'Bonus dibagikan');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelShare = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelShareService(paramOf(req, 'id'), paramOf(req, 'shareId'), req.user!), 'Bonus ditarik, bisa dibagikan lagi');
  } catch (err) {
    handleError(err, res);
  }
};

export const getBonusReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getBonusReportService(paramOf(req, 'id'), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const getWaitingShares = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getWaitingSharesService(req.user!, req.query as WaitingShareQuery), 'Berhasil mengambil bonus customer');
  } catch (err) {
    handleError(err, res);
  }
};
