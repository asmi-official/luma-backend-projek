import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { requireMenu } from '../../middlewares/require-menu';
import { getDashboard, getDashboardActivities, getDashboardProduct, getInsight, getProductRanking, getSupplyDashboard } from './controller';

const router = Router();

// omzet dan laba usaha: untuk Owner, dan karyawan yang memang sudah boleh melihat angka cabang
router.use(authenticate, requireMenu({ write: ['Cabang'] }));

router.get('/', getDashboard);
router.get('/insight', getInsight);
router.get('/products', getProductRanking);
router.get('/products/:id', getDashboardProduct);
router.get('/activities', getDashboardActivities);
router.get('/supply', getSupplyDashboard);

export default router;
