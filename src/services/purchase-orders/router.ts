import { Router } from 'express';
import { arrivalPhotosUpload, evidenceFiles, singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { cancelPayment, getPaymentDocument, resendPayment } from '../purchase-payments/controller';
import {
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  getMaterials,
  getPurchaseOrder,
  getPurchaseOrderNote,
  getPurchaseOrders,
  payPurchaseOrder,
  receiveGoods,
  resendPurchaseOrder,
} from './controller';
import { cancelShare, getBonusReport, shareBonus } from '../bonus-shares/controller';
import { getAgreedPrices } from '../supplier-agreements/controller';

const router = Router();
const proof = singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB');

router.use(authenticate, requireMenu({ write: ['Purchase Order'] }));

router.get('/', getPurchaseOrders);
router.post('/', createPurchaseOrder);
router.get('/materials', getMaterials);
router.get('/agreed-prices', getAgreedPrices);
router.get('/:id', getPurchaseOrder);
router.get('/:id/note', getPurchaseOrderNote);
router.post('/:id/note/send', resendPurchaseOrder);
router.post('/:id/receipts', evidenceFiles(arrivalPhotosUpload, ['photo', 'reject_photo'], 'Ukuran foto maksimal 10 MB'), receiveGoods);
router.post('/:id/payment', proof, payPurchaseOrder);
router.get('/:id/payments/:paymentId/document', getPaymentDocument);
router.post('/:id/payments/:paymentId/send', proof, resendPayment);
router.post('/:id/payments/:paymentId/cancel', cancelPayment);
// mengubah isi Sales Order, jadi perlu kedua menunya
const sharing = requireMenu({ write: ['Sales Order'] });
router.get('/:id/bonus-report', getBonusReport);
router.post('/:id/shares', sharing, shareBonus);
router.post('/:id/shares/:shareId/cancel', sharing, cancelShare);
router.post('/:id/close', proof, closePurchaseOrder);
router.post('/:id/cancel', proof, cancelPurchaseOrder);

export default router;
