import { Router } from 'express';
import { getAssetFolders, createAssetFolder, updateAssetFolder, deleteAssetFolder } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Pustaka Aset'] }));

router.get('/', getAssetFolders);
router.post('/', createAssetFolder);
router.put('/:id', updateAssetFolder);
router.delete('/:id', deleteAssetFolder);

export default router;
