import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { createApiKey, deleteApiKey, getApiKeys, resetApiSandbox } from './controller';

/** x-api-key untuk aplikasi luar, diatur Owner di halaman Profil (Owner diperiksa di service) */
const router = Router();

router.use(authenticate);

router.get('/', getApiKeys);
router.post('/', createApiKey);
router.post('/sandbox/reset', resetApiSandbox);
router.delete('/:id', deleteApiKey);

export default router;
