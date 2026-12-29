import { Router } from 'express';
import { deliveryReceiptUpload, returnPhotoUpload, singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import {
  cancelPurchaseReturn,
  createPurchaseReturn,
  getPurchaseReturn,
  getPurchaseReturns,
  getReturnableOrders,
  receiveRefund,
  receiveReplacement,
  getPurchaseReturnFile,
  getPurchaseReturnGoods,
  recordPurchaseReturnApproval,
  revisePurchaseReturn,
  sendPurchaseReturnDocument,
} from './controller';

const router = Router();
const PHOTO_TOO_LARGE = 'Ukuran foto maksimal 10 MB';

router.use(authenticate, requireMenu({ write: ['Return'] }));

router.get('/', getPurchaseReturns);
router.post('/', singleEvidence(returnPhotoUpload, 'photo', PHOTO_TOO_LARGE), createPurchaseReturn);
router.get('/orders', getReturnableOrders);
router.get('/:id', getPurchaseReturn);
router.post('/:id/replacement', singleEvidence(deliveryReceiptUpload, 'photo', PHOTO_TOO_LARGE), receiveReplacement);
router.post('/:id/refund', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), receiveRefund);
router.get('/:id/goods', getPurchaseReturnGoods);
router.put('/:id', revisePurchaseReturn);
router.post('/:id/approval', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), recordPurchaseReturnApproval);
router.post('/:id/send', sendPurchaseReturnDocument);
router.get('/:id/pdf', getPurchaseReturnFile);
router.post('/:id/cancel', cancelPurchaseReturn);

export default router;
