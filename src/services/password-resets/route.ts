import { Router } from 'express';
import { requestCode, resetPassword, verifyCode } from './controller';

// tanpa login: pemakainya justru sedang tidak bisa masuk
const router = Router();

router.post('/', requestCode);
router.post('/verify', verifyCode);
router.post('/confirm', resetPassword);

export default router;
