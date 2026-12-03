import { Router } from 'express';
import {
  saveMiddlewareKey,
  deleteMiddlewareKey,
  getAIConnectorStatus,
  startAILogin,
  getAILogin,
  cancelAILogin,
  checkAIAccount,
  updateAIAccount,
  disconnectAIAccount,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';

const router = Router();

// semua route wajib login. Layar login Gemini (WebSocket /login/vnc) tidak lewat
// router ini: ditangani vnc-proxy.ts di event upgrade server, aksesnya lewat tiket
router.use(authenticate);

router.get('/', getAIConnectorStatus);

// secret key middleware milik bisnis ini (dari halaman Profil web middleware)
router.put('/middleware-key', saveMiddlewareKey);
router.delete('/middleware-key', deleteMiddlewareKey);

router.post('/login', startAILogin);
router.get('/login/:id', getAILogin);
router.delete('/login/:id', cancelAILogin);

router.post('/accounts/:id/check', checkAIAccount);
router.patch('/accounts/:id', updateAIAccount);
router.delete('/accounts/:id', disconnectAIAccount);

export default router;
