import { Router } from 'express';
import { getCopy, getRunningCopies } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);

const copyMenu = requireMenu({ write: ['Produk', 'Kategori'] });

router.get('/running', copyMenu, getRunningCopies);
router.get('/:id', copyMenu, getCopy);

export default router;
