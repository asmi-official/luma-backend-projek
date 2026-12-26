import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { CHAT_MAX_FILES, CHAT_MAX_FILE_SIZE, chatUpload } from '../../config/multer';
import { detectImageType, type ChatContentPart } from '../../clients/middleware-ai';
import { OWNER_ROLE } from '../users/model';
import { BadRequestError, ForbiddenError, handleError } from '../../utils/app-error';

// base64 menambah sepertiga ukuran, dan middleware menerima paling banyak 50 MB per chat
const MAX_TOTAL_SIZE = 20 * 1024 * 1024;

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const DOCUMENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
};

const rejectFile = (message: string) => new BadRequestError('Lampiran tidak bisa dikirim', [{ field: 'files', message }]);

const MB = 1024 * 1024;
const UPLOAD_ERRORS: Partial<Record<MulterError['code'], string>> = {
  LIMIT_FILE_SIZE: `Ukuran satu file maksimal ${CHAT_MAX_FILE_SIZE / MB} MB`,
  LIMIT_FILE_COUNT: `Maksimal ${CHAT_MAX_FILES} lampiran dalam satu percakapan`,
};

export const ownerOnly = (req: Request, res: Response, next: NextFunction): void => {
  if (req.user!.role === OWNER_ROLE) return next();
  handleError(new ForbiddenError('Chat AI hanya untuk Owner'), res);
};

/** Menerima lampiran chat. Dipasang setelah ownerOnly, supaya file user lain tidak ikut dimuat ke memori. */
export const receiveAttachments = (req: Request, res: Response, next: NextFunction): void => {
  chatUpload.array('files')(req, res, (err: unknown) => {
    if (!err) return next();
    const message = err instanceof MulterError ? UPLOAD_ERRORS[err.code] : undefined;
    handleError(rejectFile(message ?? 'Lampiran gagal dibaca, silakan coba lagi'), res);
  });
};

const dataUrl = (mimeType: string, buffer: Buffer) => `data:${mimeType};base64,${buffer.toString('base64')}`;

/** multer membaca nama file sebagai latin1 */
export const attachmentName = (file: Express.Multer.File) => Buffer.from(file.originalname, 'latin1').toString('utf8');

/** Foto dikirim sebagai gambar, dokumen sebagai file yang isinya dibaca middleware menjadi teks */
export const toContentParts = (files: Express.Multer.File[]): ChatContentPart[] => {
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_SIZE) {
    throw rejectFile(`Total lampiran maksimal ${MAX_TOTAL_SIZE / MB} MB`);
  }
  return files.map((file) => {
    const filename = attachmentName(file);
    const extension = path.extname(filename).toLowerCase();

    if (IMAGE_EXTENSIONS.includes(extension)) {
      const imageType = detectImageType(file.buffer);
      if (!imageType) throw rejectFile(`${filename} bukan foto yang bisa dibaca`);
      return { type: 'image_url', image_url: { url: dataUrl(imageType, file.buffer) } };
    }
    if (extension === '.xls') throw rejectFile(`${filename} memakai format Excel lama, simpan ulang sebagai .xlsx`);

    const mimeType = DOCUMENT_TYPES[extension];
    if (!mimeType) throw rejectFile(`${filename} tidak didukung. Gunakan foto, PDF, Word, Excel, CSV, MD, atau TXT`);
    return { type: 'file', file: { filename, file_data: dataUrl(mimeType, file.buffer) } };
  });
};
