import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { allowCreditNote, cancelCreditNote, createCreditNote, getCreditNote, getCreditNoteFile, getCreditNotes, getCustomerBalances, getOrderChoices, recordTransfer, resendCreditNote, reviseCreditNote } from './controller';

const router = Router();

router.use(authenticate);

// saldo dibaca form Buat SO dan Terima Pesanan, jadi cukup menu Sales Order
router.get('/balances', requireMenu({ write: ['Sales Order', 'Debit & Credit Note'] }), getCustomerBalances);

router.use(requireMenu({ write: ['Debit & Credit Note'] }));
router.get('/', getCreditNotes);
router.post('/', createCreditNote);
router.get('/order-choices', getOrderChoices);
router.get('/:id', getCreditNote);
router.put('/:id', reviseCreditNote);
router.get('/:id/pdf', getCreditNoteFile);
router.post('/:id/allow', allowCreditNote);
router.post('/:id/send', resendCreditNote);
router.post('/:id/cancel', cancelCreditNote);
router.post('/:id/transfer', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), recordTransfer);

export default router;
