import { Router } from 'express';
import { authenticateIfPresent } from '../../middlewares/authenticate';
import { getCartPromos, getShop } from './controller';

const router = Router();

// tanpa login: dibuka pembeli dari link toko yang dibagikan supplier
router.get('/:id', getShop);
// hanya menghitung; isinya terlalu panjang untuk query string
router.post('/:id/promos', authenticateIfPresent, getCartPromos);

export default router;
