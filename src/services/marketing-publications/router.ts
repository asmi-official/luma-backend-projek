import { Router } from 'express';
import { getPublications, retryPublication, cancelPublication, markPublished, deletePublications } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Konten', 'Jadwal Tayang'] }));

// tayang dibuat otomatis oleh worker perencana dari jadwal (marketing-schedules), tidak lewat endpoint
router.get('/', getPublications);
router.post('/:id/retry', retryPublication);
router.post('/:id/cancel', cancelPublication);
router.post('/:id/mark-published', markPublished);
router.post('/delete', deletePublications);
router.delete('/:id', deletePublications);

export default router;
