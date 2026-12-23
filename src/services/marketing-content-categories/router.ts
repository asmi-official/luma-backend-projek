import { Router } from 'express';
import { getContentCategories, createContentCategory, updateContentCategory, deleteContentCategory } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Kategori Konten'] }));

router.get('/', getContentCategories);
router.post('/', createContentCategory);
router.put('/:id', updateContentCategory);
router.delete('/:id', deleteContentCategory);

export default router;
