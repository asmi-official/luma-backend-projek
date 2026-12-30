import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getCustomer, getCustomerCredit, getCustomers, getPayable, getPayables, getReceivables, saveCustomerCredit } from './controller';

const router = Router();

router.use(authenticate);
// form Sales Order perlu tahu sisa batas hutang customer-nya
router.get('/customers/:phone/credit', requireMenu({ write: ['Sales Order', 'Hutang Piutang'] }), getCustomerCredit);
// form promo dan form Bagikan Bonus memilih customer dari sini
router.get('/customers', requireMenu({ read: ['Hutang Piutang', 'Debit & Credit Note', 'Sales Order'], write: ['Hutang Piutang'] }), getCustomers);
// PO dibayar dari menu Purchase Order juga, dengan rincian yang sama
router.get('/payables/:id', requireMenu({ write: ['Purchase Order', 'Hutang Piutang'] }), getPayable);

router.use(requireMenu({ write: ['Hutang Piutang'] }));
router.get('/receivables', getReceivables);
router.get('/payables', getPayables);
router.get('/customers/:phone', getCustomer);
router.put('/customers/:phone/credit', saveCustomerCredit);

export default router;
