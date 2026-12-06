import { Router } from 'express';
import {
  createBrief,
  getAllBriefs,
  getBriefById,
  updateBrief,
  deleteBrief,
  createBriefAsset,
  updateBriefAsset,
  deleteBriefAsset,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);

router.post('/', createBrief);
router.get('/', getAllBriefs);
router.get('/:id', getBriefById);
router.put('/:id', updateBrief);
router.delete('/:id', deleteBrief);

// aset brief (logo, foto produk): file disimpan lewat service documents
router.post('/:id/assets', upload.single('file'), createBriefAsset);
router.put('/:id/assets/:assetId', upload.single('file'), updateBriefAsset);
router.delete('/:id/assets/:assetId', deleteBriefAsset);

export default router;
