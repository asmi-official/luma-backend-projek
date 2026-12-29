import { Router } from 'express';
import { deliveryReceiptUpload, singleEvidence } from '../../config/multer';
import { cancelDeliveryOrder, createDeliveryOrder, getDeliveryNote, receiveDeliveryOrder } from './controller';

// dipasang di dalam /sales-orders, jadi login dan menu Sales Order sudah diperiksa di sana
const router = Router({ mergeParams: true });

router.post('/', createDeliveryOrder);
router.get('/:deliveryId/note', getDeliveryNote);
router.post('/:deliveryId/receipt', singleEvidence(deliveryReceiptUpload, 'photo', 'Ukuran foto maksimal 10 MB'), receiveDeliveryOrder);
router.post('/:deliveryId/cancel', cancelDeliveryOrder);

export default router;
