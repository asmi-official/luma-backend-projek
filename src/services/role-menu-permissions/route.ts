import { Router } from 'express';
import {
  createRoleMenuPermission,
  updateRoleMenuPermission,
  getAllRoleMenuPermissions,
  getRoleMenuPermissionByRole,
  deleteRoleMenuPermission,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Role Pengguna'] }));

router.post('/', createRoleMenuPermission);
router.get('/', getAllRoleMenuPermissions);
// '/detail' harus didaftarkan sebelum '/:flex_param_role_id',
// kalau tidak 'detail' akan ditangkap sebagai nilai param
router.get('/detail', getRoleMenuPermissionByRole);
router.put('/:flex_param_role_id', updateRoleMenuPermission);
router.delete('/:flex_param_role_id', deleteRoleMenuPermission);

export default router;
