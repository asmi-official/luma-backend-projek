import { Router } from 'express';
import { returnPhotoUpload, singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { acceptRepayment, cancelDebitNote, createDebitNote, getCostChoices, getDebitNote, getDebitNoteFile, getDebitNoteProof, getDebitNotes, getPriceChoices, rejectRepayment, resendDebitNote, reviseDebitNote } from './controller';

const router = Router();
const readProof = singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB');

router.use(authenticate, requireMenu({ write: ['Debit & Credit Note'] }));

router.get('/', getDebitNotes);
router.post('/', readProof, createDebitNote);
router.get('/price-choices', getPriceChoices);
router.get('/cost-choices', getCostChoices);
router.get('/:id', getDebitNote);
router.put('/:id', readProof, reviseDebitNote);
router.get('/:id/pdf', getDebitNoteFile);
router.get('/:id/proofs/:usageId', getDebitNoteProof);
router.post('/:id/send', resendDebitNote);
router.post('/:id/cancel', cancelDebitNote);
router.post('/:id/payments/:paymentId/accept', singleEvidence(returnPhotoUpload, 'photo', 'Ukuran foto maksimal 10 MB'), acceptRepayment);
router.post('/:id/payments/:paymentId/reject', rejectRepayment);

export default router;
