import { Router } from 'express';
import { analystChat } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

// satu pertanyaan (dengan riwayat percakapannya) → jawaban dari data usaha sendiri
router.post('/chat', analystChat);

export default router;
