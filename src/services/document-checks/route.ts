import { Router } from 'express';
import { getDocumentCheck } from './controller';

const router = Router();

// tanpa login: dibuka siapa pun yang memindai QR di dokumennya
router.get('/:kind/:code', getDocumentCheck);

export default router;
