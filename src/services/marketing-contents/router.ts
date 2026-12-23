import { Router } from 'express';
import {
  generateContent,
  getAllContents,
  getContentById,
  updateContent,
  approveContent,
  rejectContent,
  regenerateContent,
  resumeContent,
  updateScene,
  regenerateScene,
  deleteContent,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Konten'] }));

// konten juga dibuat otomatis oleh jadwal tayang (marketing-schedules)
router.post('/generate', generateContent);
router.get('/', getAllContents);
router.get('/:id', getContentById);
router.put('/:id', updateContent);
router.post('/:id/approve', approveContent);
router.post('/:id/reject', rejectContent);
router.post('/:id/regenerate', regenerateContent);
router.post('/:id/resume', resumeContent);
router.put('/:id/scenes/:sceneId', updateScene);
router.post('/:id/scenes/:sceneId/regenerate', regenerateScene);
router.delete('/:id', deleteContent);

export default router;
