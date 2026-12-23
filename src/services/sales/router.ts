import { Router } from 'express';
import { createSale, getAllSales } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

router.post('/', createSale);
router.get('/', getAllSales);

export default router;
