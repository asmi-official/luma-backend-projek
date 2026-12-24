import { Router } from 'express';
import { cancelQrisPayment, createQrisPayment, getQrisPaymentStatus } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ write: ['Kasir'] }));

router.post('/', createQrisPayment);
router.get('/:order_id', getQrisPaymentStatus);
router.post('/:order_id/cancel', cancelQrisPayment);

export default router;
