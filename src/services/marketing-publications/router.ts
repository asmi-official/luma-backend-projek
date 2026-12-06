import { Router } from 'express';
import { getPublications, retryPublication, cancelPublication, markPublished } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

// tayang dibuat otomatis oleh worker perencana dari jadwal (marketing-schedules), tidak lewat endpoint
router.get('/', getPublications);
router.post('/:id/retry', retryPublication);
router.post('/:id/cancel', cancelPublication);
router.post('/:id/mark-published', markPublished);

export default router;
