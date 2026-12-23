import { Router } from 'express';
import {
  createSocialAccount,
  getAllSocialAccounts,
  getSocialAccountById,
  updateSocialAccount,
  deleteSocialAccount,
  checkSocialAccount,
  getSocialPlatforms,
  startSocialOAuth,
  socialOAuthCallback,
} from './controller';
import { authenticate } from '../../middlewares/authenticate';
import { MARKETING_MENUS, requireMenu } from '../../middlewares/require-menu';

const router = Router();

// dibuka oleh redirect dari Instagram/Facebook/TikTok setelah pengguna klik "Izinkan", jadi tanpa token Luma.
// siapa yang menghubungkan dibaca dari `state` bertanda tangan (dibuat di /oauth/:platform_id/start)
router.get('/oauth/:platform/callback', socialOAuthCallback);

router.use(authenticate);
router.use(requireMenu({ read: MARKETING_MENUS, write: ['Akun Sosial Media'] }));

// sebelum /:id supaya "platforms" & "oauth" tidak dianggap id
router.get('/platforms', getSocialPlatforms);
router.get('/oauth/:platform_id/start', startSocialOAuth);

router.post('/', createSocialAccount);
router.get('/', getAllSocialAccounts);
router.get('/:id', getSocialAccountById);
router.put('/:id', updateSocialAccount);
router.delete('/:id', deleteSocialAccount);
// tes ulang koneksi akun yang sudah tersimpan; hasilnya disimpan ke status & last_error
router.post('/:id/check', checkSocialAccount);

export default router;
