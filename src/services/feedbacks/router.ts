import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createFeedback, getAllFeedbacks, getFeedbackById } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { feedbackUpload } from '../../config/multer';
import { sendBadRequest } from '../../utils/api-response';

const router = Router();

// lampiran ditolak multer (tipe atau ukuran) dijawab 400 dengan pesan yang bisa ditampilkan, bukan 500
const uploadAttachment = (req: Request, res: Response, next: NextFunction) => {
  feedbackUpload.single('attachment')(req, res, (err: unknown) => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
        ? 'Ukuran lampiran maksimal 5 MB'
        : err instanceof Error
          ? err.message
          : 'File tidak valid';
    sendBadRequest(res, 'Validasi gagal', [{ field: 'attachment', message }]);
  });
};

router.use(authenticate);

// field file: `attachment` — tangkapan layar (JPG/PNG/WEBP) atau PDF, maksimal 5MB
router.post('/', uploadAttachment, createFeedback);
router.get('/', getAllFeedbacks);
router.get('/:id', getFeedbackById);

export default router;
