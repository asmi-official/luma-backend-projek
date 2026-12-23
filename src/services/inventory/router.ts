import { Router } from 'express';
import {
  createInventory,
  getAllInventories,
  getInventoryById,
  updateInventory,
  deleteInventory,
} from './controller';
import {
  createBatch,
  deleteBatch,
  getAllBatches,
  getBatchById,
  updateBatch,
} from './batch-controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Inventory'] }));

// stok masuk (belanja) yang terhubung ke banyak produk. didaftarkan sebelum '/:id'
router.post('/batches', createBatch);
router.get('/batches', getAllBatches);
router.get('/batches/:id', getBatchById);
router.put('/batches/:id', updateBatch);
router.delete('/batches/:id', deleteBatch);

router.post('/', createInventory);
router.get('/', getAllInventories);
router.get('/:id', getInventoryById);
router.put('/:id', updateInventory);
router.delete('/:id', deleteInventory);

export default router;
