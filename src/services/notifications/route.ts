import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { getNotifications, readNotifications } from './controller';

const router = Router();

router.use(authenticate);

// tanpa requireMenu: isinya sudah disaring per menu dan cabang di service
router.get('/', getNotifications);
router.post('/read', readNotifications);

export default router;
