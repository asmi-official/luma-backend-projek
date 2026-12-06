import { Router } from 'express';
import { getAssetFolders, createAssetFolder, updateAssetFolder, deleteAssetFolder } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

router.get('/', getAssetFolders);
router.post('/', createAssetFolder);
router.put('/:id', updateAssetFolder);
router.delete('/:id', deleteAssetFolder);

export default router;
