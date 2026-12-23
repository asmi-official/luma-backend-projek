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
const stockMenu = requireMenu({ write: ['Produk', 'Kasir'] });

// Kasir mengurangi stok saat transaksi, jadi boleh mengubah stok saja
const updateMenu: typeof productMenu = (req, res, next) => {
  const isStockOnly = !req.file && Object.keys(req.body ?? {}).join() === 'stock';
  return (isStockOnly ? stockMenu : productMenu)(req, res, next);
};

router.post('/', productMenu, upload.single('photo'), createProduct);
router.get('/', getAllProducts);
router.get('/:id', getProductById);
router.put('/:id', upload.single('photo'), updateMenu, updateProduct);
router.delete('/:id', productMenu, deleteProduct);

export default router;
