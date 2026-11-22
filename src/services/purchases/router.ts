import { Router } from 'express';
import {
  createPurchase,
  getAllPurchases,
  getPurchaseById,
  updatePurchase,
  deletePurchase,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);

// field file: `attachment` — bukti belanja berupa foto struk atau PDF invoice
router.post('/', upload.single('attachment'), createPurchase);
router.get('/', getAllPurchases);
router.get('/:id', getPurchaseById);
router.put('/:id', upload.single('attachment'), updatePurchase);
router.delete('/:id', deletePurchase);

export default router;
