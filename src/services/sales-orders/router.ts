import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import {
  acceptTransfer,
  cancelSalesOrder,
  confirmSalesOrder,
  createAdminSalesOrder,
  getSalesOrder,
  getSalesOrders,
  markSalesOrderSent,
  rejectSalesOrder,
  rejectTransfer,
  resendInvoice,
} from './controller';

const router = Router();

router.use(authenticate, requireMenu({ write: ['Sales Order'] }));

router.get('/', getSalesOrders);
router.post('/', createAdminSalesOrder);
router.get('/:id', getSalesOrder);
router.post('/:id/confirm', confirmSalesOrder);
router.post('/:id/reject', rejectSalesOrder);
router.post('/:id/cancel', cancelSalesOrder);
router.post('/:id/send', markSalesOrderSent);
router.post('/:id/invoice', resendInvoice);
// tidak ada jalan untuk menandai lunas sendiri: hanya Midtrans, atau bukti transfer dari customer
router.post('/:id/transfer/accept', acceptTransfer);
router.post('/:id/transfer/reject', rejectTransfer);

export default router;
