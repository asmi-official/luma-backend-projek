import { Router } from 'express';
import { approvePublicAgreement, getPublicAgreement, getPublicAgreementFile, requestAgreementChange } from './controller';

const router = Router();

// tanpa login: dibuka supplier dari link di WhatsApp
router.get('/:id', getPublicAgreement);
router.get('/:id/pdf', getPublicAgreementFile);
router.post('/:id/approve', approvePublicAgreement);
router.post('/:id/change-request', requestAgreementChange);

export default router;
