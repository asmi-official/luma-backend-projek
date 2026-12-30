import { Router } from 'express';
import {
  copyProducts,
  applyAutoCosts,
  createProduct,
  getAllProducts,
  getCostSuggestions,
  getProductById,
  getProductRecipe,
  getProductSalesAnalytics,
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
router.post('/copy', productMenu, copyProducts);
router.get('/', getAllProducts);
// sebelum /:id, supaya tidak terbaca sebagai id produk
router.get('/auto-costs', requireMenu({ write: ['Produk'] }), getCostSuggestions);
router.post('/auto-costs', productMenu, applyAutoCosts);
router.get('/:id', getProductById);
router.get('/:id/materials', requireMenu({ write: ['Produk'] }), getProductRecipe);
// angka penjualan, jadi tidak ikut terbuka seperti daftar produk
router.get('/:id/sales-analytics', requireMenu({ write: ['Produk'] }), getProductSalesAnalytics);
router.put('/:id', productMenu, upload.single('photo'), updateProduct);
router.delete('/:id', productMenu, deleteProduct);

export default router;
