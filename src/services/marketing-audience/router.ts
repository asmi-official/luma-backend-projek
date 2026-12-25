import { Router } from 'express';
import { getAudience, getAudiencePosts, refreshAudience } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Audiens'] }));

router.get('/', getAudience);
router.get('/posts', getAudiencePosts);
router.post('/:id/refresh', refreshAudience);

export default router;
