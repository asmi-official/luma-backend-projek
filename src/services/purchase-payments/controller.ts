import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { cancelPaymentService, getPaymentDocumentService, resendPaymentService } from './service';

const idsOf = ({ params }: Request) => [params['id'], params['paymentId']] as [string, string];

export const getPaymentDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getPaymentDocumentService(...idsOf(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const resendPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await resendPaymentService(...idsOf(req), req.file, req.user!), 'Bukti pembayaran terkirim');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelPayment = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelPaymentService(...idsOf(req), req.body, req.user!), 'Pembayaran dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};
