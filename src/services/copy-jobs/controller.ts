import type { Request, Response } from 'express';
import type { Transaction } from 'sequelize';
import { getCopyService, getRunningCopiesService } from './service';
import type { StartedCopy } from './types';
import sequelize from '../../databases';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

/** Balasannya tidak menunggu salinannya selesai; hasilnya datang sebagai notifikasi */
export const sendStartedCopy = async (res: Response, item: string, start: (t: Transaction) => Promise<StartedCopy>): Promise<void> => {
  try {
    const { id, run } = await sequelize.transaction(start);
    sendSuccess(res, { id }, `${item} sedang disalin. Hasilnya muncul di notifikasi.`, 202);
    void run();
  } catch (err) {
    handleError(err, res);
  }
};

export const getCopy = async (req: Request, res: Response): Promise<void> => {
  try {
    const copy = await sequelize.transaction((t) => getCopyService(String(req.params.id), req.user!, t));
    sendSuccess(res, copy, 'Berhasil mengambil salinan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getRunningCopies = async (req: Request, res: Response): Promise<void> => {
  try {
    const running = await sequelize.transaction((t) => getRunningCopiesService(req.user!, t));
    sendSuccess(res, running, 'Berhasil mengambil salinan yang sedang berjalan');
  } catch (err) {
    handleError(err, res);
  }
};
