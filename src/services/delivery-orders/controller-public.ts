import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getPublicDeliveryNoteFileService, getPublicDeliveryNoteService, sendCustomerReceiptService } from './public-note';

export const getPublicDeliveryNote = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getPublicDeliveryNoteService(req.params['id'] as string), 'Berhasil mengambil surat jalan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getPublicDeliveryNoteFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getPublicDeliveryNoteFileService(req.params['id'] as string);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const sendCustomerReceipt = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await sendCustomerReceiptService(req.params['id'] as string, req.file), 'Foto surat jalan terkirim');
  } catch (err) {
    handleError(err, res);
  }
};
