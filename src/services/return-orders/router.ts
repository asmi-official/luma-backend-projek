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
  getUnsentOrders,
  refundReturn,
  sendReplacement,
  getReturnOrderFile,
  getReturnOrderGoods,
  recordReturnOrderApproval,
  reviseReturnOrder,
  sendReturnOrderDocument,
} from './controller';

const router = Router();

router.use(authenticate, requireMenu({ write: ['Return'] }));

router.get('/', getReturnOrders);
router.post('/', singleEvidence(returnPhotoUpload, 'photo', 'Ukuran foto maksimal 10 MB'), createReturnOrder);
router.get('/deliveries', getReturnableDeliveries);
router.get('/orders', getUnsentOrders);
router.get('/:id', getReturnOrder);
router.post('/:id/replacement', sendReplacement);
router.post('/:id/refund', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), refundReturn);
router.get('/:id/goods', getReturnOrderGoods);
router.put('/:id', reviseReturnOrder);
router.post('/:id/approval', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), recordReturnOrderApproval);
router.post('/:id/send', sendReturnOrderDocument);
router.get('/:id/pdf', getReturnOrderFile);
router.post('/:id/cancel', cancelReturnOrder);

export default router;
