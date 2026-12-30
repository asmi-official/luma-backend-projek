import type { Response } from 'express';
import { handleError } from './app-error';

/** Menjalankan service lalu mengirim balasannya; error-nya dijawab dengan bentuk yang sama di semua endpoint */
export const respond = async <T>(res: Response, work: () => Promise<T>, send: (result: T) => unknown): Promise<void> => {
  try {
    send(await work());
  } catch (err) {
    handleError(err, res);
  }
};

export const sendPdf = (res: Response) => ({ name, content }: { name: string; content: Buffer }) => res.type('application/pdf').attachment(name).send(content);
