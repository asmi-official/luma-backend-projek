import { Router } from 'express';
import { ownerOnly, receiveAttachments } from './attachments';
import { analystChat, deleteChat, downloadAnalystFile, getAnswer, getChat, listChats } from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

router.use(authenticate, ownerOnly);

// satu pertanyaan (chat_id = melanjutkan obrolan) → answer_id; jawabannya ditanyakan berkala sampai status "done"
router.post('/chat', receiveAttachments, analystChat);
router.get('/answers/:id', getAnswer);

// riwayat chat milik user ini
router.get('/chats', listChats);
router.get('/chats/:id', getChat);
router.delete('/chats/:id', deleteChat);

// file yang ditulis AI di jawabannya → PDF, Word, Excel, CSV, atau MD
router.post('/files', downloadAnalystFile);

export default router;
