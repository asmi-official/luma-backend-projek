import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getDeliveryOrders } from './controller';

/** Daftar DO semua Sales Order (DO & POD). Langkah tiap DO tetap lewat /sales-orders/:id/deliveries */
const router = Router();

router.get('/', authenticate, requireMenu({ write: ['Sales Order'] }), getDeliveryOrders);

export default router;
