import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { updateCallbackService } from './callback';
import { decideAuthorizationService, getAuthorizationService } from './oauth';
import { createMcpKeyService, deleteMcpConnectionService, getMcpConnectionsService, updateMcpAccessService } from './service';

export const getMcpConnections = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getMcpConnectionsService(req.user!), 'Berhasil mengambil sambungan AI');
  } catch (err) {
    handleError(err, res);
  }
};

export const createMcpKey = async (req: Request, res: Response): Promise<void> => {
  try {
    res.set('Cache-Control', 'no-store');
    sendCreated(res, await createMcpKeyService(req.body ?? {}, req.user!), 'Key berhasil dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const updateMcpAccess = async (req: Request, res: Response): Promise<void> => {
  try {
    await updateMcpAccessService(req.params.id as string, req.body ?? {}, req.user!);
    sendSuccess(res, null, 'Izin AI berhasil disimpan');
  } catch (err) {
    handleError(err, res);
  }
};

export const updateMcpCallback = async (req: Request, res: Response): Promise<void> => {
  try {
    await updateCallbackService(req.params.id as string, req.body ?? {}, req.user!);
    sendSuccess(res, null, 'Panggilan AI berhasil disimpan');
  } catch (err) {
    handleError(err, res);
  }
};

export const deleteMcpConnection = async (req: Request, res: Response): Promise<void> => {
  try {
    await deleteMcpConnectionService(req.params.id as string, req.user!);
    sendSuccess(res, null, 'Sambungan berhasil diputuskan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getAuthorization = (req: Request, res: Response): void => {
  try {
    sendSuccess(res, getAuthorizationService(req.query.request, req.user!), 'Berhasil mengambil permintaan izin');
  } catch (err) {
    handleError(err, res);
  }
};

export const decideAuthorization = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await decideAuthorizationService(req.body ?? {}, req.user!));
  } catch (err) {
    handleError(err, res);
  }
};
