import { Router } from 'express';
import { approveSupplierPromo, getSupplierPromo, getSupplierPromoLetter, getSupplierPromoReport, requestPromoChange, stopSupplierPromo } from './controller-public';

const router = Router();

// tanpa login: dibuka supplier dari link di WhatsApp
router.get('/:id', getSupplierPromo);
router.get('/:id/letter', getSupplierPromoLetter);
router.get('/:id/report', getSupplierPromoReport);
router.post('/:id/approve', approveSupplierPromo);
router.post('/:id/change-request', requestPromoChange);
router.post('/:id/stop', stopSupplierPromo);

export default router;
