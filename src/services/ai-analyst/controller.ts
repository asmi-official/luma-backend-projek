import type { Request, Response } from 'express';
import { analystChatService, analystFileService, deleteChatService, getAnswerService, getChatService, listChatsService } from './service';
import { parsePagination, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import type { Requester } from './types';

const requesterOf = (req: Request): Requester => {
  const { email, user_id, role } = req.user!;
  return { email, user_id, role };
};

const queryText = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

export const analystChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await analystChatService(req.body ?? {}, (req.files as Express.Multer.File[] | undefined) ?? [], requesterOf(req));
    sendSuccess(res, result, 'Pertanyaan sedang dijawab', 202);
  } catch (err) {
    handleError(err, res);
  }
};

export const getAnswer = async (req: Request, res: Response): Promise<void> => {
  try {
    const answer = await getAnswerService(String(req.params.id), requesterOf(req));
    sendSuccess(res, answer, answer.status === 'done' ? 'Berhasil mendapat jawaban Chat AI' : 'Pertanyaan sedang dijawab');
  } catch (err) {
    handleError(err, res);
  }
};

export const listChats = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await listChatsService(queryText(req.query.search), page, limit, requesterOf(req));
    sendPaginated(res, rows, count, { page, limit }, 'Riwayat chat berhasil diambil');
  } catch (err) {
    handleError(err, res);
  }
};

export const getChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const chat = await getChatService(String(req.params.id), queryText(req.query.before), requesterOf(req));
    sendSuccess(res, chat, 'Obrolan berhasil diambil');
  } catch (err) {
    handleError(err, res);
  }
};

export const deleteChat = async (req: Request, res: Response): Promise<void> => {
  try {
    await deleteChatService(String(req.params.id), requesterOf(req));
    sendSuccess(res, null, 'Obrolan berhasil dihapus');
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
