import { Router } from 'express';
import { approvePublicReturn, getPublicReturn, getPublicReturnFile, requestReturnChange } from './controller-public';

const router = Router();

// tanpa login: dibuka customer atau supplier dari link di WhatsApp
router.get('/:id', getPublicReturn);
router.get('/:id/pdf', getPublicReturnFile);
router.post('/:id/approve', approvePublicReturn);
router.post('/:id/change-request', requestReturnChange);

export default router;
