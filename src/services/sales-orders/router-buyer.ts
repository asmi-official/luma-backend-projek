import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { createSalesOrders, getBuyerOrder, getBuyerOrders, getBuyerSuppliers } from './controller';

const router = Router();

// tanpa requireMenu: pembeli bukan bagian dari usaha supplier, jadi hanya pesanannya sendiri (buyer_id) yang terbuka
router.use(authenticate);

router.post('/', createSalesOrders);
router.get('/', getBuyerOrders);
router.get('/suppliers', getBuyerSuppliers);
router.get('/:id', getBuyerOrder);

export default router;
