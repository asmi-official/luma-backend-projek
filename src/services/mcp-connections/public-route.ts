import { Router } from 'express';
import {
  authorizationServerMetadata,
  authorize,
  handleMcp,
  issueToken,
  registerClient,
  requirePublicUrl,
  resourceMetadata,
} from './public-controller';
import { MCP_PATH } from './service';

/** Pintu untuk aplikasi AI, dipasang di akar domain karena spesifikasi MCP menentukan letak /.well-known */
const router = Router();

router.all(MCP_PATH, handleMcp);

router.use(['/.well-known', '/oauth'], requirePublicUrl);
router.get(['/.well-known/oauth-protected-resource', `/.well-known/oauth-protected-resource${MCP_PATH}`], resourceMetadata);
router.get('/.well-known/oauth-authorization-server', authorizationServerMetadata);
router.post('/oauth/register', registerClient);
router.get('/oauth/authorize', authorize);
router.post('/oauth/token', issueToken);

export default router;
