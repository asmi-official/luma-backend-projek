import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { cancelProduction, finishProduction, getMaterialPlan, getProduction, getProductions, startProduction } from './controller';

const router = Router();

router.use(authenticate, requireMenu({ write: ['Produksi'] }));

router.get('/', getProductions);
router.post('/', startProduction);
router.get('/materials', getMaterialPlan);
router.get('/:id', getProduction);
router.post('/:id/finish', finishProduction);
router.post('/:id/cancel', cancelProduction);

export default router;
