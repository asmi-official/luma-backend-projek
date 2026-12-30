import { Router } from 'express';
import { singleEvidence, transferProofUpload } from '../../config/multer';
import { approveSupplierNote, getSupplierNote, getSupplierNoteFile, getSupplierNoteProof, requestNoteChange, sendRepayment } from './controller-public';

const router = Router();

// tanpa login: dibuka supplier dari link di WhatsApp
router.get('/:id', getSupplierNote);
router.get('/:id/pdf', getSupplierNoteFile);
router.get('/:id/proofs/:usageId', getSupplierNoteProof);
router.post('/:id/approve', approveSupplierNote);
router.post('/:id/change-request', requestNoteChange);
router.post('/:id/payments', singleEvidence(transferProofUpload, 'proof', 'Ukuran file maksimal 5 MB'), sendRepayment);

export default router;
