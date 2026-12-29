import multer from 'multer';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { sendBadRequest } from '../utils/api-response';

const fileFilter = (_req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowedMimeTypes = [
    // images
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/svg+xml',
    // documents
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    // text
    'text/plain',
    'text/csv',
    // archives
    'application/zip',
    'application/x-rar-compressed',
  ];

  if (allowedMimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`Tipe file tidak didukung: ${file.mimetype}`));
  }
};

const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // max 10MB
  },
});

// Pustaka Aset pemasaran: gambar & video (video lebih besar dari dokumen biasa).
// SVG tidak diterima karena tidak bisa dibaca AI sebagai gambar referensi
export const MEDIA_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MEDIA_VIDEO_MIME_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

export const mediaUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    if ([...MEDIA_IMAGE_MIME_TYPES, ...MEDIA_VIDEO_MIME_TYPES].includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Tipe file tidak didukung: ${file.mimetype}. Gunakan JPG, PNG, WEBP, GIF, MP4, MOV, atau WEBM`));
    }
  },
  limits: {
    fileSize: 100 * 1024 * 1024, // max 100MB (video)
  },
});

// Unggah Konten pemasaran: gambar jadi untuk postingan, slide, atau Story
export const CONTENT_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const CONTENT_IMAGE_MAX_SIZE = 10 * 1024 * 1024;

export const contentImageUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    if (CONTENT_IMAGE_MIME_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Tipe file tidak didukung: ${file.mimetype}. Gunakan JPG, PNG, atau WEBP`));
    }
  },
  limits: {
    fileSize: CONTENT_IMAGE_MAX_SIZE,
  },
});

// Lampiran laporan Bantuan & Masukan: tangkapan layar atau PDF, maksimal 5MB
export const FEEDBACK_ATTACHMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const FEEDBACK_ATTACHMENT_MAX_SIZE = 5 * 1024 * 1024;

export const feedbackUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (_req, file, cb) => {
    if (FEEDBACK_ATTACHMENT_MIME_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Tipe file tidak didukung: ${file.mimetype}. Gunakan JPG, PNG, WEBP, atau PDF`));
    }
  },
  limits: {
    fileSize: FEEDBACK_ATTACHMENT_MAX_SIZE,
  },
});

// Bukti transfer Sales Order, diunggah tanpa login lewat link tagihan. Isi filenya diperiksa lagi di service
export const TRANSFER_PROOF_MAX_SIZE = 5 * 1024 * 1024;
export const transferProofUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: TRANSFER_PROOF_MAX_SIZE } });

// Foto surat jalan yang ditandatangani, langsung dari kamera HP. Isi filenya diperiksa lagi di service
export const deliveryReceiptUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 10 * 1024 * 1024 } });

// Barang PO datang: foto surat jalan supplier, dan foto barang yang ditolak kalau ada
export const arrivalPhotosUpload = multer({ storage: multer.memoryStorage(), limits: { files: 2, fileSize: 10 * 1024 * 1024 } });

// Foto barang rusak untuk return, langsung dari kamera HP. Isi filenya diperiksa lagi di service
export const returnPhotoUpload = multer({ storage: multer.memoryStorage(), limits: { files: 1, fileSize: 10 * 1024 * 1024 } });

/** File yang terlalu besar dibalas dengan pesan yang bisa dibaca pengguna */
const readEvidence = (read: RequestHandler, field: string, tooLarge: string) => (req: Request, res: Response, next: NextFunction) => {
  read(req, res, (err: unknown) => {
    if (!err) return next();
    const isTooLarge = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
    const source = err instanceof multer.MulterError ? err.field : undefined;
    sendBadRequest(res, 'Validasi gagal', [{ field: source ?? field, message: isTooLarge ? tooLarge : 'File tidak valid' }]);
  });
};

export const singleEvidence = (uploader: multer.Multer, field: string, tooLarge: string) => readEvidence(uploader.single(field), field, tooLarge);

/** Beberapa foto bukti sekaligus, satu untuk tiap field. Terbaca di req.files */
export const evidenceFiles = (uploader: multer.Multer, fields: [string, ...string[]], tooLarge: string) =>
  readEvidence(uploader.fields(fields.map((name) => ({ name, maxCount: 1 }))), fields[0], tooLarge);

// Lampiran Chat AI. Jenisnya diperiksa dari nama & isi file di service (ai-analyst/attachments.ts), karena HP
// sering mengirim .md dan .csv dengan tipe yang salah
export const CHAT_MAX_FILES = 10;
export const CHAT_MAX_FILE_SIZE = 10 * 1024 * 1024;

export const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: CHAT_MAX_FILES,
    fileSize: CHAT_MAX_FILE_SIZE,
  },
});

export default upload;
