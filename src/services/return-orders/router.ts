import { Router } from 'express';
import { returnPhotoUpload, singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import {
  cancelReturnOrder,
  createReturnOrder,
  getReturnableDeliveries,
  getReturnOrder,
  getReturnOrders,
  refundReturn,
  sendReplacement,
} from './controller';

const router = Router();

router.use(authenticate, requireMenu({ write: ['Return'] }));

router.get('/', getReturnOrders);
router.post('/', singleEvidence(returnPhotoUpload, 'photo', 'Ukuran foto maksimal 10 MB'), createReturnOrder);
router.get('/deliveries', getReturnableDeliveries);
router.get('/:id', getReturnOrder);
router.post('/:id/replacement', sendReplacement);
router.post('/:id/refund', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), refundReturn);
router.post('/:id/cancel', cancelReturnOrder);

export default router;
