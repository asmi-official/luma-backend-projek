import { Router } from 'express';
import { getCustomerMenu } from './controller';

const router = Router();

// tanpa login: dibuka pelanggan dari QR code cabang
router.get('/:company_id', getCustomerMenu);

export default router;
