import { Router } from 'express';
import { ownerOnly, receiveAttachments } from './attachments';
import { analystChat, downloadAnalystFile } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate, ownerOnly);

// satu pertanyaan (dengan riwayat percakapannya) → jawaban dari data usaha sendiri dan lampirannya
router.post('/chat', receiveAttachments, analystChat);

// file yang ditulis AI di jawabannya → PDF, Word, Excel, CSV, atau MD
router.post('/files', downloadAnalystFile);

export default router;
