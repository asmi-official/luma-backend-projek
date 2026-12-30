import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { approveSalesInvoice, getSalesInvoice, getSalesInvoiceFile, paySalesInvoice, requestSalesInvoiceChange, sendTransferProof } from './controller-invoice';

const router = Router();

// tanpa login: dibuka customer dari link di invoice, yang belum tentu punya akun
router.get('/:id', getSalesInvoice);
router.get('/:id/pdf', getSalesInvoiceFile);
router.post('/:id/approve', approveSalesInvoice);
router.post('/:id/change-request', requestSalesInvoiceChange);
router.post('/:id/pay', paySalesInvoice);
router.post('/:id/transfer-proof', singleEvidence(transferProofUpload, 'proof', 'Ukuran bukti maksimal 5 MB'), sendTransferProof);

export default router;
