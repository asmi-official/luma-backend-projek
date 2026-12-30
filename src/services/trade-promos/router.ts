import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { allowTradePromo, createTradePromo, getTradePromo, getTradePromoLetter, getTradePromoReport, getTradePromos, resendTradePromo, reviseTradePromo, stopTradePromo } from './controller';

const router = Router();

// form Debit Note memilih promo yang diklaim dari sini
router.use(authenticate, requireMenu({ read: ['Promo & Kesepakatan', 'Debit & Credit Note'], write: ['Promo & Kesepakatan'] }));

router.get('/', getTradePromos);
router.post('/', createTradePromo);
router.get('/:id', getTradePromo);
router.put('/:id', reviseTradePromo);
router.get('/:id/letter', getTradePromoLetter);
router.get('/:id/report', getTradePromoReport);
router.post('/:id/send', resendTradePromo);
router.post('/:id/allow', allowTradePromo);
router.post('/:id/stop', stopTradePromo);

export default router;
