import { Router } from 'express';
import { cancelPayment, checkPayment, createTransaction, getAllTransactions, getTransactionById, midtransCallback, refundTransaction, sendReceipt } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();
const kasir = requireMenu({ write: ['Kasir'] });
const history = requireMenu({ write: ['Kasir', 'Riwayat Transaksi'] });

// dipanggil server Midtrans, jadi tanpa login
router.post('/:id/midtrans-callback', midtransCallback);

router.use(authenticate);

router.post('/', kasir, createTransaction);
router.get('/', history, getAllTransactions);
router.get('/:id', history, getTransactionById);
router.post('/:id/receipt', history, sendReceipt);
router.post('/:id/check-payment', history, checkPayment);
router.post('/:id/cancel-payment', kasir, cancelPayment);
// sengaja bukan menu Kasir: kasir yang bisa membatalkan sendiri bisa mengantongi uangnya
router.post('/:id/refund', requireMenu({ write: ['Riwayat Transaksi'] }), refundTransaction);

export default router;
