import { Router } from 'express';
import { approveCustomerCredit, getCustomerCredit, getCustomerCreditFile, requestCustomerCreditChange } from './controller-public';

const router = Router();

// tanpa login: dibuka customer dari link di WhatsApp
router.get('/:id', getCustomerCredit);
router.get('/:id/pdf', getCustomerCreditFile);
router.post('/:id/approve', approveCustomerCredit);
router.post('/:id/change-request', requestCustomerCreditChange);

export default router;
