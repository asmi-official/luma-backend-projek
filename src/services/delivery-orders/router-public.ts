import { Router } from 'express';
import { deliveryReceiptUpload, singleEvidence } from '../../config/multer';
import { getPublicDeliveryNote, getPublicDeliveryNoteFile, sendCustomerReceipt } from './controller-public';

const router = Router();

// tanpa login: dibuka penerima barang dari link di WhatsApp
router.get('/:id', getPublicDeliveryNote);
router.get('/:id/pdf', getPublicDeliveryNoteFile);
router.post('/:id/receipt', singleEvidence(deliveryReceiptUpload, 'photo', 'Ukuran foto maksimal 10 MB'), sendCustomerReceipt);

export default router;
