import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  generateContent,
  uploadContent,
  getAllContents,
  getContentById,
  getContentMakers,
  updateContent,
  approveContent,
  rejectContent,
  regenerateContent,
  resumeContent,
  updateScene,
  regenerateScene,
  deleteContent,
} from './controller';
import { getManualBrief, submitManualContent } from './manual-controller';
import { MAX_SLIDES } from './model';
import { contentImageUpload, CONTENT_IMAGE_MAX_SIZE } from '../../config/multer';
import { sendBadRequest } from '../../utils/api-response';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

const uploadError = (err: unknown): string => {
  if (!(err instanceof multer.MulterError)) return err instanceof Error ? err.message : 'File tidak valid';
  if (err.code === 'LIMIT_FILE_SIZE') return `Ukuran gambar maksimal ${CONTENT_IMAGE_MAX_SIZE / 1024 / 1024} MB`;
  return `Maksimal ${MAX_SLIDES} gambar sekali unggah`;
};

const uploadImages = (req: Request, res: Response, next: NextFunction) => {
  contentImageUpload.array('images', MAX_SLIDES)(req, res, (err: unknown) => {
    if (!err) return next();
    sendBadRequest(res, 'Validasi gagal', [{ field: 'images', message: uploadError(err) }]);
  });
};

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Konten'] }));

// konten juga dibuat otomatis oleh jadwal tayang (marketing-schedules)
router.post('/generate', generateContent);
router.post('/upload', uploadImages, uploadContent);
router.get('/', getAllContents);
router.get('/makers', getContentMakers);
router.get('/:id', getContentById);
router.get('/:id/brief', getManualBrief);
router.post('/:id/result', uploadImages, submitManualContent);
router.put('/:id', updateContent);
router.post('/:id/approve', approveContent);
router.post('/:id/reject', rejectContent);
router.post('/:id/regenerate', regenerateContent);
router.post('/:id/resume', resumeContent);
router.put('/:id/scenes/:sceneId', updateScene);
router.post('/:id/scenes/:sceneId/regenerate', regenerateScene);
router.delete('/:id', deleteContent);

export default router;
