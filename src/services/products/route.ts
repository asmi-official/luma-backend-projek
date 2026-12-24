import { Router } from 'express';
import {
  createProduct,
  getAllProducts,
  getProductById,
  updateProduct,
  deleteProduct,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);

const productMenu = requireMenu({ read: 'any', write: ['Produk'] });

router.post('/', productMenu, upload.single('photo'), createProduct);
router.get('/', getAllProducts);
router.get('/:id', getProductById);
router.put('/:id', productMenu, upload.single('photo'), updateProduct);
router.delete('/:id', productMenu, deleteProduct);

export default router;
