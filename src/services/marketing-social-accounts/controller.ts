import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  createSocialAccountService,
  getAllSocialAccountsService,
  getSocialAccountByIdService,
  updateSocialAccountService,
  deleteSocialAccountService,
  checkSocialAccountService,
  getSocialPlatformsService,
  startSocialOAuthService,
  completeSocialOAuthService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { AppError, handleError } from '../../utils/app-error';
import logger from '../../config/logger';
import { parseFilterQuery, parseSortQuery, buildWhereFromFilters, buildOrderFromSort } from '../../utils/query-filter';

// owner_id sengaja tidak ikut: selalu di-resolve dari token, bukan dari query.
// token juga tidak bisa difilter maupun diurutkan
const SOCIAL_ACCOUNT_FILTERABLE_KEYS = [
  'id',
  'platform_id',
  'account_name',
  'username',
  'publish_mode',
  'status',
  'is_active',
  'token_expires_at',
  'last_checked_at',
  'user_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

const buildSocialAccountQueryOptions = (req: Request) => {
  const { filter, sort, order: orderDirection } = req.query as { filter?: string; sort?: string; order?: string };
  const filters = parseFilterQuery(filter);
  const sortCondition = parseSortQuery(sort, orderDirection);

  return {
    where: buildWhereFromFilters(filters, SOCIAL_ACCOUNT_FILTERABLE_KEYS),
    order: buildOrderFromSort(sortCondition, SOCIAL_ACCOUNT_FILTERABLE_KEYS),
  };
};

// create & update mengetes koneksi ke platform di dalam transaksi:
// bila token tidak bisa login / tidak punya akses, semuanya di-rollback
export const createSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createSocialAccountService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Akun sosial media berhasil dihubungkan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllSocialAccounts = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { where, order } = buildSocialAccountQueryOptions(req);
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { search } = req.query as { search?: string };

    const { rows, count, count_by_platform, count_needs_attention } = await getAllSocialAccountsService(
      { user_id, role },
      where,
      order,
      page,
      limit,
      t,
      search
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data akun sosial media', {
      count_by_platform,
      count_needs_attention,
    });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getSocialAccountById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getSocialAccountByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail akun sosial media');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateSocialAccountService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Akun sosial media berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteSocialAccountService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Akun sosial media berhasil diputuskan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// hasil cek (berhasil atau gagal) disimpan, jadi transaksi di-commit di kedua kasus
export const checkSocialAccount = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const { account, connected } = await checkSocialAccountService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(
      res,
      account,
      connected ? 'Koneksi akun sosial media aktif' : 'Akun sosial media perlu dihubungkan ulang'
    );
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getSocialPlatforms = async (_req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getSocialPlatformsService(t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil platform sosial media');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// FE membuka url ini di popup/tab: halaman login resmi platform
export const startSocialOAuth = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await startSocialOAuthService(req.params['platform_id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Link login berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

/**
 * Halaman kecil yang dibuka platform setelah login (di popup). Hasilnya dikirim ke halaman Luma
 * yang membuka popup (postMessage ke FRONTEND_URL), lalu popup menutup sendiri. Bila dibuka di tab
 * biasa (mis. di HP), halaman ini menampilkan hasilnya dan tombol kembali ke Luma.
 */
/**
 * Cara menambah akun lain bila login barusan hanya memakai akun yang masih login di browser.
 * Dialog Facebook (juga untuk Instagram) punya tautan ganti akun sendiri; TikTok tidak, jadi harus keluar dulu
 */
const addAnotherAccountHint = (platformName: string): string => {
  switch (platformName.toLowerCase()) {
    case 'facebook':
      return 'Untuk menambah Halaman lain, klik Hubungkan lalu pilih "Edit pengaturan" dan centang Halamannya. Untuk akun Facebook lain, klik "Login ke akun lain" di jendela Facebook.';
    case 'instagram':
      return 'Untuk menambah akun Instagram lain, klik Hubungkan lalu pilih "Edit pengaturan" dan centang akunnya. Bila akunnya dikelola akun Facebook lain, klik "Login ke akun lain" di jendela Facebook.';
    default:
      return `Untuk menambah akun lain, keluar dulu dari akun ini di situs ${platformName} pada browser ini, lalu klik Hubungkan lagi.`;
  }
};

const oauthResultPage = (result: {
  ok: boolean;
  title: string;
  message: string;
  account_name?: string;
  /** login ini hanya memperbarui akun yang sudah ada */
  reconnected?: boolean;
}) => {
  const frontendUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, '') || '';
  const payload = JSON.stringify({ source: 'luma-social-oauth', ...result }).replace(/</g, '\\u003c');
  const target = JSON.stringify(frontendUrl || '*');
  const backLink = frontendUrl ? `${frontendUrl}/pemasaran/akun-sosial-media` : '/';
  const color = result.ok ? '#149042' : '#c83e50';

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(result.title)} · Luma</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #fbfbfb; color: #20242d; }
  .card { max-width: 360px; margin: 16px; padding: 24px; background: #fff; border: 1px solid #ebedf1;
          border-radius: 16px; text-align: center; }
  h1 { font-size: 16px; margin: 0 0 8px; color: ${color}; }
  p { font-size: 13px; line-height: 1.5; color: #6a7789; margin: 0 0 16px; }
  a { display: inline-block; padding: 8px 16px; border-radius: 8px; background: #4e5bd6; color: #fdfeff;
      text-decoration: none; font-size: 14px; font-weight: 600; }
</style>
</head>
<body>
<div class="card">
  <h1>${escapeHtml(result.title)}</h1>
  <p>${escapeHtml(result.message)}</p>
  <a href="${escapeHtml(backLink)}">Kembali ke Luma</a>
</div>
<script>
  (function () {
    var payload = ${payload};
    if (window.opener) {
      try { window.opener.postMessage(payload, ${target}); } catch (e) {}
      setTimeout(function () { window.close(); }, 1200);
    }
  })();
</script>
</body>
</html>`;
};

// dibuka oleh redirect dari platform (tanpa token Luma): siapa yang menghubungkan dibaca dari state
export const socialOAuthCallback = async (req: Request, res: Response): Promise<void> => {
  const { code, state, error, error_description } = req.query as Record<string, string | undefined>;
  const t = await sequelize.transaction();
  try {
    if (error) {
      await t.rollback();
      res
        .status(200)
        .type('html')
        .send(oauthResultPage({ ok: false, title: 'Login dibatalkan', message: error_description || 'Akun tidak jadi dihubungkan.' }));
      return;
    }

    const { platformName, accounts, allReconnected } = await completeSocialOAuthService(
      req.params['platform'] as string,
      code,
      state,
      t
    );

    await t.commit();
    // Facebook bisa menghubungkan beberapa Halaman sekaligus
    const names = accounts.map((account) => account.account_name).join(', ');
    res.status(200).type('html').send(
      oauthResultPage(
        allReconnected
          ? {
              // platform langsung memakai akun yang masih login di browser ini
              ok: true,
              title: 'Akun ini sudah terhubung',
              reconnected: true,
              message: `${names || 'Akun'} sudah ada di Luma, izinnya diperbarui. ${addAnotherAccountHint(platformName)}`,
              account_name: names,
            }
          : {
              ok: true,
              title: accounts.length > 1 ? `${accounts.length} akun terhubung` : 'Akun terhubung',
              message: `${names || 'Akun'} sudah terhubung ke Luma. Jendela ini akan menutup sendiri.`,
              account_name: names,
            }
      )
    );
  } catch (err) {
    await t.rollback();
    const message =
      err instanceof AppError ? (err.errors?.[0]?.message ?? err.message) : 'Terjadi kesalahan, silakan coba lagi.';
    if (!(err instanceof AppError) || err.statusCode >= 500) {
      logger.error(`[social-oauth] callback ${req.params['platform']}: ${err instanceof Error ? err.message : String(err)}`);
    }
    res.status(200).type('html').send(oauthResultPage({ ok: false, title: 'Akun gagal dihubungkan', message }));
  }
};

