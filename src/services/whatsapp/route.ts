import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { getWhatsapp, linkWhatsapp, unlinkWhatsapp } from './controller';

const router = Router();

// tanpa :id, karena satu Owner hanya punya satu nomor pengirim
router.use(authenticate);
router.get('/', getWhatsapp);
router.post('/link', linkWhatsapp);
router.delete('/', unlinkWhatsapp);

export default router;
