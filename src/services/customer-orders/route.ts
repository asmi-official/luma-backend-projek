import { Router } from 'express';
import { createCustomerOrder, getCustomerOrder } from './controller';

const router = Router();

// tanpa login: dipakai pelanggan dari menu QR dan link invoice-nya
router.post('/', createCustomerOrder);
router.get('/:id', getCustomerOrder);

export default router;
