import { Router } from 'express';
import {
  createPurchase,
  getAllPurchases,
  getPurchaseById,
  updatePurchase,
  deletePurchase,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getSimilarOrders } from '../purchase-orders/similar';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Pengeluaran'] }));

// field file: `attachment` — bukti belanja berupa foto struk atau PDF invoice
router.post('/', upload.single('attachment'), createPurchase);
router.get('/', getAllPurchases);
router.get('/similar-orders', getSimilarOrders);
router.get('/:id', getPurchaseById);
router.put('/:id', upload.single('attachment'), updatePurchase);
router.delete('/:id', deletePurchase);

export default router;
