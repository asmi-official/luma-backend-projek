import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getWhatsappService, linkWhatsappService, unlinkWhatsappService } from './service';

export const getWhatsapp = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getWhatsappService(req.user!), 'Berhasil mengambil status WhatsApp usaha');
  } catch (err) {
    handleError(err, res);
  }
};

export const linkWhatsapp = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await linkWhatsappService(req.user!), 'Masukkan kode ini di WhatsApp Anda');
  } catch (err) {
    handleError(err, res);
  }
};

export const unlinkWhatsapp = async (req: Request, res: Response): Promise<void> => {
  try {
    await unlinkWhatsappService(req.user!);
    sendSuccess(res, null, 'WhatsApp usaha berhasil diputuskan');
  } catch (err) {
    handleError(err, res);
  }
};
