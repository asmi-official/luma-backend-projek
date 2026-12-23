import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { getAssets, createAsset, updateAsset, deleteAsset } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';
import { mediaUpload } from '../../config/multer';
import { sendBadRequest } from '../../utils/api-response';

const router = Router();

// file ditolak multer (tipe atau ukuran) dijawab 400 dengan pesan yang bisa ditampilkan, bukan 500
const uploadMedia = (req: Request, res: Response, next: NextFunction) => {
  mediaUpload.fields([
    { name: 'file', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ])(req, res, (err: unknown) => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
        ? 'Ukuran file maksimal 100 MB'
        : err instanceof Error
          ? err.message
          : 'File tidak valid';
    sendBadRequest(res, 'Validasi gagal', [{ field: 'file', message }]);
  });
};

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Pustaka Aset'] }));

router.get('/', getAssets);
router.post('/', uploadMedia, createAsset);
router.put('/:id', updateAsset);
router.delete('/:id', deleteAsset);

export default router;
