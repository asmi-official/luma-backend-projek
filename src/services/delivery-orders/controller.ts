import type { Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { cancelDeliveryOrderService, createDeliveryOrderService, getDeliveryNoteService, receiveDeliveryOrderService } from './service';

const ids = ({ params }: Request): [string, string] => [params['id'] as string, params['deliveryId'] as string];

export const createDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await createDeliveryOrderService(req.params['id'] as string, req.body, req.user!), 'DO dibuat');
  } catch (err) {
    handleError(err, res);
  }
};

export const getDeliveryNote = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, content } = await getDeliveryNoteService(...ids(req), req.user!);
    res.type('application/pdf').attachment(name).send(content);
  } catch (err) {
    handleError(err, res);
  }
};

export const receiveDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await receiveDeliveryOrderService(...ids(req), req.file, req.user!), 'DO selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelDeliveryOrder = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelDeliveryOrderService(...ids(req), req.user!), 'DO dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};
