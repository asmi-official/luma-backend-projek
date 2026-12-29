import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { approvePublicReturnService, getPublicReturnFileService, getPublicReturnService, requestReturnChangeService } from './public';

const idOf = (req: Request) => req.params['id'] as string;

export const getPublicReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getPublicReturnService(idOf(req)), 'Berhasil mengambil return');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPublicReturnFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getPublicReturnFileService(idOf(req));
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const approvePublicReturn = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await approvePublicReturnService(idOf(req), req.body), 'Return disetujui');
  } catch (err) {
    handleError(err, res);
  }
};

export const requestReturnChange = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await requestReturnChangeService(idOf(req), req.body), 'Permintaan terkirim');
  } catch (err) {
    handleError(err, res);
  }
};
