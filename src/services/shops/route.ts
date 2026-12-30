import { Router } from 'express';
import { getCartPromos, getShop } from './controller';

const router = Router();

// tanpa login: dibuka pembeli dari link toko yang dibagikan supplier
router.get('/:id', getShop);
// hanya menghitung; isinya terlalu panjang untuk query string
router.post('/:id/promos', getCartPromos);

export default router;
