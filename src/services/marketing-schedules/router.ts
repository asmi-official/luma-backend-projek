import { Router } from 'express';
import { createSchedule, getAllSchedules, getScheduleById, updateSchedule, setScheduleActive, deleteSchedule } from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Jadwal Tayang'] }));

router.post('/', createSchedule);
router.get('/', getAllSchedules);
router.get('/:id', getScheduleById);
router.put('/:id', updateSchedule);
router.patch('/:id/active', setScheduleActive);
router.delete('/:id', deleteSchedule);

export default router;
