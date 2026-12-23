import type { Request, Response } from 'express';
import { analystChatService, analystFileService } from './service';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

// tanpa transaksi database: datanya dibaca lewat middleware dan luma-mcp, read only
export const analystChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, user_id, role } = req.user!;
    const result = await analystChatService(req.body ?? {}, (req.files as Express.Multer.File[] | undefined) ?? [], { user_id, role, email });
    sendSuccess(res, result, 'Berhasil mendapat jawaban Chat AI');
  } catch (err) {
    handleError(err, res);
  }
};

export const downloadAnalystFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, mimeType, buffer } = await analystFileService(req.body ?? {});
    res.attachment(name).type(mimeType).send(buffer);
  } catch (err) {
    handleError(err, res);
  }
};
