import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { closeShift, getCurrentShift, getShift, getShifts, openShift } from './controller';
import { SHIFT_REPORT_MENU } from './service';

const router = Router();
const kasir = requireMenu({ write: ['Kasir'] });

router.use(authenticate);

router.get('/', requireMenu({ write: [SHIFT_REPORT_MENU] }), getShifts);
router.get('/current', kasir, getCurrentShift);
router.get('/:id', requireMenu({ write: [SHIFT_REPORT_MENU] }), getShift);
router.post('/', kasir, openShift);
router.post('/:id/close', requireMenu({ write: ['Kasir', SHIFT_REPORT_MENU] }), closeShift);

export default router;
