import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  saveMiddlewareKeyService,
  deleteMiddlewareKeyService,
  getAIConnectorStatusService,
  startAILoginService,
  getAILoginService,
  cancelAILoginService,
  saveAIKeyService,
  checkAIAccountService,
  updateAIAccountService,
  disconnectAIAccountService,
} from './service';
import { sendSuccess, sendCreated } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

// simpan / ganti secret key middleware bisnis: dites ke middleware di dalam transaksi,
// key ditolak = rollback (key lama tetap dipakai)
export const saveMiddlewareKey = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await saveMiddlewareKeyService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Akun Middleware AI berhasil dihubungkan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteMiddlewareKey = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteMiddlewareKeyService({ user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Akun Middleware AI berhasil diputuskan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// status & akun AI tanpa transaksi database: semua data akun AI ada di middleware

export const getAIConnectorStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await getAIConnectorStatusService(req.user!);
    sendSuccess(res, result, 'Berhasil mengambil status koneksi AI');
  } catch (err) {
    handleError(err, res);
  }
};

export const startAILogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await startAILoginService(req.body ?? {}, req.user!);
    sendCreated(res, result, 'Jendela login dibuka');
  } catch (err) {
    handleError(err, res);
  }
};

export const getAILogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await getAILoginService(req.params.id as string, req.user!);
    sendSuccess(res, result, 'Berhasil mengambil status login');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelAILogin = async (req: Request, res: Response): Promise<void> => {
  try {
    await cancelAILoginService(req.params.id as string, req.user!);
    sendSuccess(res, null, 'Login dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};

export const saveAIKey = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await saveAIKeyService(req.body ?? {}, req.user!);
    sendSuccess(res, result, 'API key berhasil disimpan');
  } catch (err) {
    handleError(err, res);
  }
};

export const checkAIAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await checkAIAccountService(req.params.id as string, req.user!);
    sendSuccess(res, result, 'Akun AI berhasil dicek');
  } catch (err) {
    handleError(err, res);
  }
};

export const updateAIAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await updateAIAccountService(req.params.id as string, req.body ?? {}, req.user!);
    sendSuccess(res, result, 'Akun AI berhasil diupdate');
  } catch (err) {
    handleError(err, res);
  }
};

export const disconnectAIAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    await disconnectAIAccountService(req.params.id as string, req.user!);
    sendSuccess(res, null, 'Akun AI berhasil diputuskan');
  } catch (err) {
    handleError(err, res);
  }
};
