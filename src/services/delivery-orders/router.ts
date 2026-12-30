import { Router } from 'express';
import { deliveryReceiptUpload, singleEvidence } from '../../config/multer';
import { requireMenu } from '../../middlewares/require-menu';
import {
  acceptReceipt,
  cancelDeliveryOrder,
  createDeliveryOrder,
  getDeliveryNote,
  markOriginal,
  receiveDeliveryOrder,
  rejectReceipt,
  resendNote,
} from './controller';

// dipasang di dalam /sales-orders, jadi login dan menunya sudah diperiksa di sana. Menu Return ikut boleh, karena DO
// penggantinya diselesaikan dengan langkah yang sama; hanya kiriman pesanan baru yang khusus Sales Order
const router = Router({ mergeParams: true });

router.post('/', requireMenu({ write: ['Sales Order'] }), createDeliveryOrder);
router.get('/:deliveryId/note', getDeliveryNote);
router.post('/:deliveryId/note/send', resendNote);
router.post('/:deliveryId/receipt', singleEvidence(deliveryReceiptUpload, 'photo', 'Ukuran foto maksimal 10 MB'), receiveDeliveryOrder);
router.post('/:deliveryId/receipt/accept', acceptReceipt);
router.post('/:deliveryId/receipt/reject', rejectReceipt);
router.post('/:deliveryId/original', markOriginal);
router.post('/:deliveryId/cancel', cancelDeliveryOrder);

export default router;
