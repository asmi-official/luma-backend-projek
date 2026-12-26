import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate';
import { createMcpKey, decideAuthorization, deleteMcpConnection, getAuthorization, getMcpConnections, updateMcpAccess, updateMcpCallback } from './controller';

const router = Router();

router.use(authenticate);

// menu Luma MCP: alamat MCP, daftar sambungan, dan pembuatan x-api-key (khusus Owner, diperiksa di service)
router.get('/', getMcpConnections);
router.post('/', createMcpKey);

// halaman Izinkan: aplikasi AI minta masuk lewat login Luma
router.get('/authorization', getAuthorization);
router.post('/authorization', decideAuthorization);

router.put('/:id/access', updateMcpAccess);
router.put('/:id/callback', updateMcpCallback);
router.delete('/:id', deleteMcpConnection);

export default router;
