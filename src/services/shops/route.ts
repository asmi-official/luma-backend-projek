import { Router } from 'express';
import { getShop } from './controller';

const router = Router();

// tanpa login: dibuka pembeli dari link toko yang dibagikan supplier
router.get('/:id', getShop);

export default router;
