import { Router } from 'express';
import {
  createFlexParam,
  bulkCreateFlexParam,
  copyCategories,
  getAllFlexParams,
  getFlexParamById,
  getFlexParamsByType,
  getFlexParamsByHeaderId,
  updateFlexParam,
  deleteFlexParam,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);

router.post('/', upload.single('photo'), createFlexParam);
router.post('/bulk', upload.array('photos'), bulkCreateFlexParam);
router.post('/categories/copy', requireMenu({ write: ['Kategori'] }), copyCategories);
router.get('/', getAllFlexParams);
router.get('/type/:type_param', getFlexParamsByType);
router.get('/header/:header_id', getFlexParamsByHeaderId);
router.get('/:id', getFlexParamById);
router.put('/:id', upload.single('photo'), updateFlexParam);
router.delete('/:id', deleteFlexParam);

export default router;
