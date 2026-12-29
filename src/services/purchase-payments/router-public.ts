import { Router } from 'express';
import { denySupplierPayment, getSupplierPayment, getSupplierPaymentFile, receiveSupplierPayment } from './controller-public';

const router = Router();

// tanpa login: dibuka supplier dari link di WhatsApp
router.get('/:id', getSupplierPayment);
router.get('/:id/pdf', getSupplierPaymentFile);
router.post('/:id/received', receiveSupplierPayment);
router.post('/:id/not-received', denySupplierPayment);

export default router;
