import { Router } from 'express';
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
  rejectSalesOrder,
  rejectTransfer,
  resendInvoice,
} from './controller';

const router = Router();

router.use(authenticate);

// SO menjadi sent sesudah semua barangnya diterima lewat DO
router.use('/:id/deliveries', requireMenu({ write: ['Sales Order', 'Return'] }), deliveryOrders);

router.use(requireMenu({ write: ['Sales Order'] }));

router.get('/', getSalesOrders);
router.post('/', createAdminSalesOrder);
router.get('/:id', getSalesOrder);
router.post('/:id/confirm', confirmSalesOrder);
router.post('/:id/reject', rejectSalesOrder);
router.post('/:id/cancel', cancelSalesOrder);
router.get('/:id/invoice', getInvoiceFile);
router.post('/:id/invoice', resendInvoice);
// tidak ada jalan untuk menandai lunas sendiri: hanya Midtrans, atau bukti transfer dari customer
router.post('/:id/transfer/accept', acceptTransfer);
router.post('/:id/transfer/reject', rejectTransfer);

export default router;
