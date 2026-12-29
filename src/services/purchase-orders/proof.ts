import { parseEvidence } from '../../utils/file-signature';

export const parseTransferProof = (file: Express.Multer.File | undefined) => parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-transfer');
