import { Router } from 'express';
import { getContentCategories, createContentCategory, updateContentCategory, deleteContentCategory } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

router.get('/', getContentCategories);
router.post('/', createContentCategory);
router.put('/:id', updateContentCategory);
router.delete('/:id', deleteContentCategory);

export default router;
