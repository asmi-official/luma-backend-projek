import { Router } from 'express';
import { receiveAttachments } from './attachments';
import { analystChat } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate);

// satu pertanyaan (dengan riwayat percakapannya) → jawaban dari data usaha sendiri dan lampirannya
router.post('/chat', receiveAttachments, analystChat);

export default router;
