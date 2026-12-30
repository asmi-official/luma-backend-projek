import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getMaterials } from '../purchase-orders/controller';
import { createAgreement, getAgreement, getPriceOverlap, getAgreementFile, resendAgreement, reviseAgreement, stopAgreement } from './controller';

const router = Router();
const readProof = singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB');

router.use(authenticate, requireMenu({ write: ['Debit & Credit Note'] }));

router.post('/', readProof, createAgreement);
router.get('/materials', getMaterials);
router.get('/price-overlap', getPriceOverlap);
router.get('/:id', getAgreement);
router.put('/:id', readProof, reviseAgreement);
router.get('/:id/pdf', getAgreementFile);
router.post('/:id/send', resendAgreement);
router.post('/:id/stop', stopAgreement);

export default router;
