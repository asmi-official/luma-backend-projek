import { Router } from 'express';
import {
  activatePaymentGateway,
  createPaymentGateway,
  getPaymentGateway,
  updatePaymentGateway,
  deletePaymentGateway,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

// semua route wajib login: isinya credential payment gateway
router.use(authenticate);

// tanpa :id — 1 owner hanya punya 1 credential per mode (sandbox/production), resource-nya di-resolve dari token
router.post('/', createPaymentGateway);
router.get('/', getPaymentGateway);
router.put('/', updatePaymentGateway);
router.put('/active', activatePaymentGateway);
router.delete('/', deletePaymentGateway);

export default router;
