import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getCustomer, getCustomerCredit, getCustomers, getPayables, getReceivables, saveCustomerCredit } from './controller';

const router = Router();

router.use(authenticate);
// form Sales Order perlu tahu sisa batas hutang customer-nya
router.get('/customers/:phone/credit', requireMenu({ write: ['Sales Order', 'Hutang Piutang'] }), getCustomerCredit);

router.use(requireMenu({ write: ['Hutang Piutang'] }));
router.get('/receivables', getReceivables);
router.get('/payables', getPayables);
router.get('/customers', getCustomers);
router.get('/customers/:phone', getCustomer);
router.put('/customers/:phone/credit', saveCustomerCredit);

export default router;
