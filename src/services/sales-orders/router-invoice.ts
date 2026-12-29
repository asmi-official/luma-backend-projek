import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { transferProofUpload } from '../../config/multer';
import { sendBadRequest } from '../../utils/api-response';
import { getSalesInvoice, paySalesInvoice, sendTransferProof } from './controller-invoice';

const router = Router();

const uploadProof = (req: Request, res: Response, next: NextFunction) => {
  transferProofUpload.single('proof')(req, res, (err: unknown) => {
    if (!err) return next();
    const isTooLarge = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
    sendBadRequest(res, 'Validasi gagal', [{ field: 'proof', message: isTooLarge ? 'Ukuran bukti maksimal 5 MB' : 'File tidak valid' }]);
  });
};

// tanpa login: dibuka customer dari link di invoice, yang belum tentu punya akun
router.get('/:id', getSalesInvoice);
router.post('/:id/pay', paySalesInvoice);
router.post('/:id/transfer-proof', uploadProof, sendTransferProof);

export default router;
