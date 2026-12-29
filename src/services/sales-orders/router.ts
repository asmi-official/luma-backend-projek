import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import deliveryOrders from '../delivery-orders/router';
import {
  acceptTransfer,
  cancelSalesOrder,
  confirmSalesOrder,
  createAdminSalesOrder,
  getInvoiceFile,
  getSalesOrder,
  getSalesOrders,
  refundExcess,
  rejectSalesOrder,
  rejectTransfer,
  resendInvoice,
} from './controller';

const router = Router();
// bukti uang yang dikembalikan ke customer
const proof = singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB');

router.use(authenticate);

// SO menjadi sent sesudah semua barangnya diterima lewat DO
router.use('/:id/deliveries', requireMenu({ write: ['Sales Order', 'Return'] }), deliveryOrders);

router.use(requireMenu({ write: ['Sales Order'] }));

router.get('/', getSalesOrders);
router.post('/', createAdminSalesOrder);
router.get('/:id', getSalesOrder);
router.post('/:id/confirm', confirmSalesOrder);
router.post('/:id/reject', rejectSalesOrder);
router.post('/:id/cancel', proof, cancelSalesOrder);
router.get('/:id/invoice', getInvoiceFile);
router.post('/:id/invoice', resendInvoice);
// tidak ada jalan untuk menandai lunas sendiri: hanya Midtrans, atau bukti transfer dari customer
router.post('/:id/transfer/accept', acceptTransfer);
router.post('/:id/transfer/reject', rejectTransfer);
router.post('/:id/transfer/refund', proof, refundExcess);

export default router;
