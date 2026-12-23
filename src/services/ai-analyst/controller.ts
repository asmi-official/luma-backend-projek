import type { Request, Response } from 'express';
import { analystChatService } from './service';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

// tanpa transaksi database: datanya dibaca lewat middleware dan luma-mcp, read only
export const analystChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, user_id, role } = req.user!;
    const result = await analystChatService(req.body ?? {}, { user_id, role, email });
    sendSuccess(res, result, 'Berhasil mendapat jawaban Analis AI');
  } catch (err) {
    handleError(err, res);
  }
};
