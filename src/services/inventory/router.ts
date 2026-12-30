import { Router } from 'express';
import { createBatch, deleteBatch, getAllBatches, getBatchById, updateBatch } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

import { getSimilarOrders } from '../purchase-orders/similar';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Inventory'] }));

// stok masuk (belanja) yang terhubung ke banyak produk
router.post('/batches', createBatch);
router.get('/batches', getAllBatches);
router.get('/batches/similar-orders', getSimilarOrders);
router.get('/batches/:id', getBatchById);
router.put('/batches/:id', updateBatch);
router.delete('/batches/:id', deleteBatch);

export default router;
