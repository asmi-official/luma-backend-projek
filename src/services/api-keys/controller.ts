import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { createApiKeyService, deleteApiKeyService, getApiKeysService, resetApiSandboxService } from './service';

export const getApiKeys = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getApiKeysService(req.user!), 'Berhasil mengambil key API');
  } catch (err) {
    handleError(err, res);
  }
};

export const createApiKey = async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    sendCreated(res, await createApiKeyService(req.body ?? {}, req.user!), 'Key API berhasil dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const deleteApiKey = async (req: Request, res: Response): Promise<void> => {
  try {
    await deleteApiKeyService(req.params.id as string, req.user!);
    sendSuccess(res, null, 'Key API berhasil dicabut');
  } catch (err) {
    handleError(err, res);
  }
};

export const resetApiSandbox = async (req: Request, res: Response): Promise<void> => {
  try {
    await resetApiSandboxService(req.user!);
    sendSuccess(res, null, 'Data contoh berhasil dikembalikan seperti semula');
  } catch (err) {
    handleError(err, res);
  }
};
