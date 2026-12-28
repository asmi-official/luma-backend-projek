import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { confirmSalesOrder, getSalesOrder, getSalesOrders, rejectSalesOrder } from './controller';

const router = Router();

router.use(authenticate, requireMenu({ write: ['Sales Order'] }));

router.get('/', getSalesOrders);
router.get('/:id', getSalesOrder);
router.post('/:id/confirm', confirmSalesOrder);
router.post('/:id/reject', rejectSalesOrder);

export default router;
