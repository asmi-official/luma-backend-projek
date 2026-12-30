import { Router } from 'express';
import { approveSupplierOrder, getSupplierBonusReport, getSupplierOrder, getSupplierOrderFile, requestChange } from './controller-public';

const router = Router();

// tanpa login: dibuka supplier dari link di WhatsApp
router.get('/:id', getSupplierOrder);
router.get('/:id/pdf', getSupplierOrderFile);
router.get('/:id/bonus-report', getSupplierBonusReport);
router.post('/:id/approve', approveSupplierOrder);
router.post('/:id/change-request', requestChange);

export default router;
