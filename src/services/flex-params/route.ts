import { Router } from 'express';
import {
  createFlexParam,
  bulkCreateFlexParam,
  getAllFlexParams,
  getFlexParamById,
  getFlexParamsByType,
  getFlexParamsByHeaderId,
  updateFlexParam,
  deleteFlexParam,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import upload from '../../config/multer';

const router = Router();

router.use(authenticate);

router.post('/', upload.single('photo'), createFlexParam);
router.post('/bulk', upload.array('photos'), bulkCreateFlexParam);
router.get('/', getAllFlexParams);
router.get('/type/:type_param', getFlexParamsByType);
router.get('/header/:header_id', getFlexParamsByHeaderId);
router.get('/:id', getFlexParamById);
router.put('/:id', upload.single('photo'), updateFlexParam);
router.delete('/:id', deleteFlexParam);

export default router;
