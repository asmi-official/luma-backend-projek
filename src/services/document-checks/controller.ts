import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getDocumentCheckService } from './service';

export const getDocumentCheck = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getDocumentCheckService(req.params['kind'] as string, req.params['code'] as string), 'Dokumen ditemukan');
  } catch (err) {
    handleError(err, res);
  }
};
