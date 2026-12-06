import { Router } from 'express';
import {
  generateContent,
  getAllContents,
  getContentById,
  updateContent,
  approveContent,
  rejectContent,
  regenerateContent,
  deleteContent,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

// konten juga dibuat otomatis oleh jadwal tayang (marketing-schedules)
router.post('/generate', generateContent);
router.get('/', getAllContents);
router.get('/:id', getContentById);
router.put('/:id', updateContent);
router.post('/:id/approve', approveContent);
router.post('/:id/reject', rejectContent);
router.post('/:id/regenerate', regenerateContent);
router.delete('/:id', deleteContent);

export default router;
