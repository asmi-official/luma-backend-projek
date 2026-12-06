import { Router } from 'express';
import { createSchedule, getAllSchedules, getScheduleById, updateSchedule, setScheduleActive, deleteSchedule } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

router.post('/', createSchedule);
router.get('/', getAllSchedules);
router.get('/:id', getScheduleById);
router.put('/:id', updateSchedule);
router.patch('/:id/active', setScheduleActive);
router.delete('/:id', deleteSchedule);

export default router;
