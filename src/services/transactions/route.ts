import { Router } from 'express';
import { cancelPayment, checkPayment, createTransaction, getAllTransactions, getCustomerOrders, getTransactionById, getTransactionMaterials, midtransCallback, refundTransaction, sendReceipt, setOrderDelivered } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();
const kasir = requireMenu({ write: ['Kasir'] });
const customerOrders = requireMenu({ write: ['Order Customer'] });
const history = requireMenu({ write: ['Kasir', 'Riwayat Transaksi'] });

// dipanggil server Midtrans, jadi tanpa login
router.post('/:id/midtrans-callback', midtransCallback);

router.use(authenticate);

router.post('/', kasir, createTransaction);
router.get('/', history, getAllTransactions);
router.get('/customer-orders', customerOrders, getCustomerOrders);
router.get('/:id', history, getTransactionById);
// kasir tidak perlu tahu isi gudang
router.get('/:id/materials', history, requireMenu({ write: ['Inventory'] }), getTransactionMaterials);
router.post('/:id/receipt', history, sendReceipt);
router.post('/:id/delivery', customerOrders, setOrderDelivered);
router.post('/:id/check-payment', history, checkPayment);
router.post('/:id/cancel-payment', kasir, cancelPayment);
// sengaja bukan menu Kasir: kasir yang bisa membatalkan sendiri bisa mengantongi uangnya
router.post('/:id/refund', requireMenu({ write: ['Riwayat Transaksi'] }), refundTransaction);

export default router;
