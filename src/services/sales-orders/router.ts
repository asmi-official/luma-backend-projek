import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import deliveryOrders from '../delivery-orders/router';
import {
  acceptTransfer,
  allowShipping,
  cancelSalesOrder,
  changeTerms,
  confirmSalesOrder,
  createAdminSalesOrder,
  extendDueDate,
  getInvoiceFile,
  getSalesOrder,
  getSalesOrders,
  refundExcess,
  rejectSalesOrder,
  rejectTransfer,
  resendInvoice,
  writeOff,
} from './controller';
import { getWaitingShares } from '../bonus-shares/controller';
import { previewOrderPromos } from '../trade-promos/controller';

const router = Router();
// bukti uang yang dikembalikan ke customer
const proof = singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB');

router.use(authenticate);

// SO menjadi sent sesudah semua barangnya diterima lewat DO
router.use('/:id/deliveries', requireMenu({ write: ['Sales Order', 'Return'] }), deliveryOrders);

// menagih, memberi waktu, dan menutup tagihan juga dilakukan dari menu Hutang Piutang
const billing = requireMenu({ write: ['Sales Order', 'Hutang Piutang'] });
// bonus dan potongan dari PO yang menunggu SO customer ini. Di atas /:id supaya tidak terbaca sebagai id
router.get('/bonus-shares', requireMenu({ write: ['Sales Order'] }), getWaitingShares);
router.get('/:id', billing, getSalesOrder);
router.post('/:id/invoice', billing, resendInvoice);
router.put('/:id/due-date', billing, extendDueDate);
router.post('/:id/write-off', billing, writeOff);

router.use(requireMenu({ write: ['Sales Order'] }));

router.get('/', getSalesOrders);
router.post('/', createAdminSalesOrder);
// promo yang cocok dengan isi form, sebelum SO-nya disimpan
router.post('/promos', previewOrderPromos);
router.post('/:id/confirm', confirmSalesOrder);
router.post('/:id/reject', rejectSalesOrder);
router.post('/:id/cancel', proof, cancelSalesOrder);
router.get('/:id/invoice', getInvoiceFile);
router.put('/:id/payment-terms', changeTerms);
router.post('/:id/allow-shipping', allowShipping);
// tidak ada jalan untuk menandai lunas sendiri: hanya Midtrans, atau bukti transfer dari customer
router.post('/:id/transfer/accept', acceptTransfer);
router.post('/:id/transfer/reject', rejectTransfer);
router.post('/:id/transfer/refund', proof, refundExcess);

export default router;
