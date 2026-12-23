import { Op, Transaction, WhereOptions, OrderItem } from 'sequelize';
import jwt from 'jsonwebtoken';
import {
  createSocialAccount,
  findAllSocialAccounts,
  findSocialAccountById,
  findSocialAccountWithTokens,
  findDuplicateSocialAccount,
  updateSocialAccount,
  deleteSocialAccount,
  countSocialAccountSummary,
  findSocialPlatforms,
  findIdsWithRefreshToken,
} from './repository';
import { findFlexParamById } from '../flex-params/repository';
import { resolveOwnerId } from '../products/service';
import { assertBranchAccess, assertSameBranch, branchScope, resolveBranch } from '../access/service';
import { OWNER_ROLE } from '../users/model';
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/app-error';
import { encrypt, decrypt } from '../../utils/encryption';
import {
  getSocialConnection,
  getSocialOAuth,
  type SocialConnection,
  type SocialProfile,
  type SocialTokens,
} from '../../clients/social-media';
import type MarketingSocialAccount from './model';
import { PUBLISH_MODES, type MarketingSocialAccountAttributes, type PublishMode } from './model';
import { CreateSocialAccountInput, UpdateSocialAccountInput, Requester } from './types';

export const SOCIAL_PLATFORM_TYPE = 'SOCIAL_PLATFORMS';

// sebelum dipakai memposting, token yang habis dalam waktu ini diperpanjang dulu
const USE_REFRESH_LEAD_MS = 5 * 60 * 1000;

// akun sosial media adalah kunci akses bisnis, jadi hanya Owner yang boleh mengubahnya
// (sama seperti credential payment gateway). Karyawan tetap bisa melihat daftarnya.
const assertOwner = (requester: { role: string }): void => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Hanya Owner yang dapat mengatur akun sosial media');
  }
};

const resolvePlatform = async (platform_id: string | undefined, t: Transaction) => {
  if (!platform_id?.trim()) {
    throw new BadRequestError('Validasi gagal', [{ field: 'platform_id', message: 'Platform wajib dipilih' }]);
  }

  const platform = await findFlexParamById(platform_id.trim(), t);
  if (!platform || platform.type_param !== SOCIAL_PLATFORM_TYPE || !platform.active) {
    throw new BadRequestError('Validasi gagal', [{ field: 'platform_id', message: 'Platform tidak ditemukan atau tidak aktif' }]);
  }
  return platform;
};

const resolvePublishMode = (value: string | undefined, fallback: PublishMode): PublishMode => {
  if (value === undefined || value === null || value === '') return fallback;
  if (!PUBLISH_MODES.includes(value as PublishMode)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'publish_mode', message: `Cara tayang harus salah satu dari: ${PUBLISH_MODES.join(', ')}` },
    ]);
  }
  return value as PublishMode;
};

const parseExpiresAt = (value: string | undefined): Date | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'token_expires_at', message: 'Tanggal berlaku token tidak valid (format ISO 8601)' },
    ]);
  }
  return date;
};

const requireConnection = (platformName: string): SocialConnection => {
  const connection = getSocialConnection(platformName);
  if (!connection) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'publish_mode', message: `Posting otomatis ke ${platformName} belum didukung, pilih cara tayang manual` },
    ]);
  }
  return connection;
};

const decryptTokens = (account: MarketingSocialAccount): SocialTokens | null => {
  if (!account.access_token) return null;
  return {
    access_token: decrypt(account.access_token),
    refresh_token: account.refresh_token ? decrypt(account.refresh_token) : null,
    expires_at: account.token_expires_at,
    scopes: account.scopes,
    account_id: account.external_id,
  };
};

// token selalu disimpan terenkripsi, tidak pernah plain text
const tokenColumns = (tokens: SocialTokens) => ({
  access_token: encrypt(tokens.access_token),
  refresh_token: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
  token_expires_at: tokens.expires_at,
  scopes: tokens.scopes,
});

const profileColumns = (profile: SocialProfile) => ({
  external_id: profile.external_id,
  account_name: profile.account_name,
  username: profile.username,
  avatar_url: profile.avatar_url,
});

/**
 * Tes koneksi ke platform: token dicoba membaca profil akun. Bila platform punya refresh token
 * (TikTok), refresh token juga dicoba sekali supaya masa berlakunya pasti. Gagal = throw,
 * dan controller me-rollback transaksi sehingga tidak ada yang tersimpan.
 */
const testConnection = async (
  connection: SocialConnection,
  tokens: SocialTokens,
  scope: { company_id: string | null; platform_id: string; excludeId: string | null },
  t: Transaction
) => {
  const verified = await connection.verify(tokens);
  let finalTokens = verified.tokens;
  if (finalTokens.refresh_token && connection.canRefresh()) {
    finalTokens = await connection.refresh(finalTokens);
  }

  // akun yang sama tidak boleh dihubungkan dua kali di cabang yang sama
  const duplicate = await findDuplicateSocialAccount(
    scope.company_id,
    scope.platform_id,
    verified.profile.external_id,
    scope.excludeId,
    t
  );
  if (duplicate) {
    throw new ConflictError('Akun sudah terhubung', [
      { field: 'access_token', message: `Akun ${verified.profile.account_name} sudah terhubung sebelumnya` },
    ]);
  }

  return { profile: verified.profile, tokens: finalTokens };
};

/**
 * auto_renew = token diperpanjang Luma sendiri sebelum habis (punya refresh token & platformnya bisa),
 * jadi pengguna tidak perlu memperhatikan tanggal habisnya. Ditambahkan ke data response, token tidak ikut
 */
const withAutoRenew = async <T extends MarketingSocialAccount>(accounts: T[], t: Transaction): Promise<T[]> => {
  const refreshable = await findIdsWithRefreshToken(accounts.map((account) => account.id), t);
  for (const account of accounts) {
    const platformName = (account.get('platform') as { value_param?: string } | null)?.value_param ?? '';
    const autoRenew = refreshable.has(account.id) && Boolean(getSocialConnection(platformName)?.canRefresh());
    // bukan kolom tabel: ditempel ke dataValues supaya ikut terkirim di JSON response
    Object.assign(account.dataValues, { auto_renew: autoRenew });
  }
  return accounts;
};

const getOwnedAccount = async (id: string, requester: { user_id: string; role: string }, t: Transaction, withTokens = false) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const account = withTokens ? await findSocialAccountWithTokens(id, t) : await findSocialAccountById(id, t);
  if (!account || account.owner_id !== owner_id) throw new NotFoundError('Akun sosial media tidak ditemukan');
  await assertBranchAccess(requester, account.company_id, t, 'Akun sosial media tidak ditemukan');
  return account;
};

export const createSocialAccountService = async (input: CreateSocialAccountInput, requester: Requester, t: Transaction) => {
  assertOwner(requester);
  const { owner_id } = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
  const platform = await resolvePlatform(input.platform_id, t);
  const accessToken = input.access_token?.trim();
  const publish_mode = resolvePublishMode(input.publish_mode, accessToken ? 'api' : 'manual');

  if (publish_mode === 'manual') {
    const account_name = input.account_name?.trim();
    if (!account_name) {
      throw new BadRequestError('Validasi gagal', [{ field: 'account_name', message: 'Nama akun wajib diisi' }]);
    }
    const created = await createSocialAccount(
      {
        platform_id: platform.id,
        publish_mode,
        account_name,
        username: input.username?.trim() || null,
        is_active: input.is_active ?? true,
        user_id: requester.user_id,
        owner_id,
        company_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    return findSocialAccountById(created.id, t);
  }

  const connection = requireConnection(platform.value_param);
  if (!accessToken) {
    throw new BadRequestError('Validasi gagal', [{ field: 'access_token', message: 'Access token wajib diisi untuk posting otomatis' }]);
  }
  const tokens: SocialTokens = {
    access_token: accessToken,
    refresh_token: input.refresh_token?.trim() || null,
    expires_at: parseExpiresAt(input.token_expires_at),
    scopes: null,
  };

  // simpan dulu, lalu tes koneksi di transaksi yang sama: kalau gagal, controller me-rollback
  const created = await createSocialAccount(
    {
      platform_id: platform.id,
      publish_mode,
      account_name: input.account_name?.trim() || platform.value_param,
      ...tokenColumns(tokens),
      is_active: input.is_active ?? true,
      user_id: requester.user_id,
      owner_id,
      company_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  const { profile, tokens: verifiedTokens } = await testConnection(
    connection,
    tokens,
    { company_id, platform_id: platform.id, excludeId: created.id },
    t
  );

  await updateSocialAccount(
    created.id,
    {
      ...profileColumns(profile),
      ...tokenColumns(verifiedTokens),
      status: 'connected',
      last_error: null,
      last_checked_at: new Date(),
    },
    t
  );

  return findSocialAccountById(created.id, t);
};

export const getAllSocialAccountsService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string,
  company_id?: string
) => {
  const { owner_id } = await resolveOwnerId(requester, t);

  const scope = await branchScope(requester, owner_id, company_id, t);
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    ...scope,
    ...(keyword && {
      [Op.and]: [
        {
          [Op.or]: [
            { account_name: { [Op.iLike]: '%' + keyword + '%' } },
            { username: { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ],
    }),
  };

  const { rows, count } = await findAllSocialAccounts(effectiveWhere, order, page, limit, t);
  await withAutoRenew(rows, t);
  // ringkasan dihitung untuk seluruh akun cabang itu, tidak ikut filter, supaya kartu di atas tabel tetap utuh
  const summary = await countSocialAccountSummary(scope, t);

  return { rows, count, ...summary };
};

export const getSocialAccountByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const [account] = await withAutoRenew([await getOwnedAccount(id, requester, t)], t);
  return account;
};

export const updateSocialAccountService = async (
  id: string,
  input: UpdateSocialAccountInput,
  requester: Requester,
  t: Transaction
) => {
  assertOwner(requester);
  const account = await getOwnedAccount(id, requester, t, true);
  assertSameBranch(account.company_id, input.company_id);
  const platformName = (account.get('platform') as { value_param?: string } | null)?.value_param ?? '';

  const publish_mode = resolvePublishMode(input.publish_mode, account.publish_mode);
  const is_active = input.is_active ?? account.is_active;
  const changes: Partial<MarketingSocialAccountAttributes> = { publish_mode, is_active, updated_by: requester.email };

  // nama & username akun otomatis hanya bisa diubah manual; yang terhubung diambil dari platform
  if (publish_mode === 'manual') {
    if (input.account_name !== undefined) {
      const account_name = input.account_name.trim();
      if (!account_name) {
        throw new BadRequestError('Validasi gagal', [{ field: 'account_name', message: 'Nama akun tidak boleh kosong' }]);
      }
      changes.account_name = account_name;
    }
    if (input.username !== undefined) changes.username = input.username.trim() || null;
  }

  // token baru menggantikan yang lama; yang tidak dikirim tetap dipakai
  const current = decryptTokens(account);
  const newAccessToken = input.access_token?.trim();
  const tokens: SocialTokens | null =
    newAccessToken || current
      ? {
          access_token: newAccessToken || current!.access_token,
          refresh_token: input.refresh_token?.trim() || (newAccessToken ? null : current?.refresh_token ?? null),
          expires_at: input.token_expires_at ? parseExpiresAt(input.token_expires_at) : newAccessToken ? null : current?.expires_at ?? null,
          scopes: newAccessToken ? null : current?.scopes ?? null,
        }
      : null;
  if (tokens) Object.assign(changes, tokenColumns(tokens));

  // simpan dulu, lalu tes koneksi di transaksi yang sama: kalau gagal, controller me-rollback
  await updateSocialAccount(id, changes, t);

  // akun nonaktif atau manual tidak dipakai memposting otomatis, jadi tidak perlu (dan tidak bisa) dites
  if (publish_mode === 'api' && is_active) {
    const connection = requireConnection(platformName);
    if (!tokens) {
      throw new BadRequestError('Validasi gagal', [{ field: 'access_token', message: 'Access token wajib diisi untuk posting otomatis' }]);
    }

    const { profile, tokens: verifiedTokens } = await testConnection(
      connection,
      tokens,
      { company_id: account.company_id, platform_id: account.platform_id, excludeId: id },
      t
    );

    await updateSocialAccount(
      id,
      {
        ...profileColumns(profile),
        ...tokenColumns(verifiedTokens),
        status: 'connected',
        last_error: null,
        last_checked_at: new Date(),
      },
      t
    );
  }

  return findSocialAccountById(id, t);
};

export const deleteSocialAccountService = async (id: string, requester: Requester, t: Transaction) => {
  assertOwner(requester);
  await getOwnedAccount(id, requester, t);
  await deleteSocialAccount(id, requester.email, t);
};

/**
 * Cek koneksi akun yang sudah tersimpan (tombol "Cek Koneksi"). Berbeda dengan create/update,
 * hasil gagal TIDAK di-rollback: statusnya justru disimpan supaya terlihat di tabel.
 */
export const checkSocialAccountService = async (id: string, requester: Requester, t: Transaction) => {
  assertOwner(requester);
  const account = await getOwnedAccount(id, requester, t, true);
  const platformName = (account.get('platform') as { value_param?: string } | null)?.value_param ?? '';
  const tokens = decryptTokens(account);

  if (account.publish_mode !== 'api' || !tokens) {
    throw new BadRequestError('Akun ini memakai cara tayang manual, tidak ada koneksi yang bisa dicek');
  }

  const connection = requireConnection(platformName);
  try {
    const { profile, tokens: verifiedTokens } = await connection.verify(tokens);
    await updateSocialAccount(
      id,
      {
        ...profileColumns(profile),
        ...tokenColumns(verifiedTokens),
        status: 'connected',
        last_error: null,
        last_checked_at: new Date(),
        updated_by: requester.email,
      },
      t
    );
    return { account: await findSocialAccountById(id, t), connected: true };
  } catch (err) {
    if (!(err instanceof AppError) || err.statusCode !== 400) throw err;
    await updateSocialAccount(
      id,
      {
        status: 'expired',
        last_error: err.errors?.[0]?.message ?? err.message,
        last_checked_at: new Date(),
        updated_by: requester.email,
      },
      t
    );
    return { account: await findSocialAccountById(id, t), connected: false };
  }
};

/**
 * Perpanjang token satu akun (dipakai worker auto-refresh dan sebelum memposting).
 * Gagal tidak melempar error: akun ditandai expired bila tokennya sudah habis, dan alasannya disimpan.
 */
export const refreshSocialAccountTokenService = async (id: string, t: Transaction): Promise<boolean> => {
  const account = await findSocialAccountWithTokens(id, t);
  if (!account) return false;

  const platformName = (account.get('platform') as { value_param?: string } | null)?.value_param ?? '';
  const connection = getSocialConnection(platformName);
  const tokens = decryptTokens(account);
  if (!connection || !tokens) return false;

  const isExpired = account.token_expires_at !== null && account.token_expires_at.getTime() <= Date.now();

  if (!connection.canRefresh()) {
    if (isExpired && account.status !== 'expired') {
      await updateSocialAccount(
        id,
        { status: 'expired', last_error: `Token ${platformName} habis dan tidak bisa diperpanjang otomatis, hubungkan ulang akun`, updated_by: 'system' },
        t
      );
    }
    return false;
  }

  try {
    const refreshed = await connection.refresh(tokens);
    await updateSocialAccount(
      id,
      { ...tokenColumns(refreshed), status: 'connected', last_error: null, last_checked_at: new Date(), updated_by: 'system' },
      t
    );
    return true;
  } catch (err) {
    const message = err instanceof AppError ? (err.errors?.[0]?.message ?? err.message) : String(err);
    await updateSocialAccount(
      id,
      {
        // token yang belum habis tetap bisa dipakai, jadi statusnya baru berubah saat benar-benar habis
        ...(isExpired && { status: 'expired' as const }),
        last_error: `Gagal memperpanjang token: ${message}`,
        last_checked_at: new Date(),
        updated_by: 'system',
      },
      t
    );
    return false;
  }
};

/**
 * Access token yang siap dipakai memposting. Akun nonaktif, manual, atau belum terhubung ditolak,
 * dan token yang hampir habis diperpanjang dulu.
 */
export const getUsableAccessTokenService = async (id: string, t: Transaction): Promise<string> => {
  const account = await findSocialAccountWithTokens(id, t);
  if (!account) throw new NotFoundError('Akun sosial media tidak ditemukan');
  if (!account.is_active) throw new BadRequestError('Akun sosial media sedang dinonaktifkan');
  if (account.publish_mode !== 'api') throw new BadRequestError('Akun ini memakai cara tayang manual');

  const expiresSoon =
    account.token_expires_at !== null && account.token_expires_at.getTime() - Date.now() <= USE_REFRESH_LEAD_MS;
  if (expiresSoon) await refreshSocialAccountTokenService(id, t);

  const fresh = await findSocialAccountWithTokens(id, t);
  const tokens = fresh ? decryptTokens(fresh) : null;
  if (!fresh || !tokens || fresh.status !== 'connected') {
    throw new BadRequestError('Akun sosial media perlu dihubungkan ulang');
  }
  return tokens.access_token;
};

// ---------- login resmi (OAuth): tombol "Hubungkan" ----------

const OAUTH_STATE_AUDIENCE = 'luma-social-oauth';
const OAUTH_STATE_TTL = '10m';

interface OAuthState {
  uid: string;
  role: string;
  email: string;
  pid: string; // platform_id
  cid: string; // company_id: cabang yang membuka tombol Hubungkan
}

const platformKey = (platformName: string) => platformName.trim().toLowerCase();

const oauthSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new AppError('JWT_SECRET tidak ditemukan di .env', 500);
  return secret;
};

/**
 * Alamat callback yang didaftarkan di aplikasi platform (mis. "Valid OAuth Redirect URIs" Instagram).
 * OAUTH_REDIRECT_BASE_URL = alamat publik backend Luma (wajib HTTPS untuk Instagram & TikTok),
 * kosong = BASE_URL.
 */
export const socialOAuthRedirectUri = (platformName: string): string => {
  const base = (process.env.OAUTH_REDIRECT_BASE_URL?.trim() || process.env.BASE_URL?.trim() || '').replace(/\/+$/, '');
  return `${base}/api/marketing-social-accounts/oauth/${platformKey(platformName)}/callback`;
};

/** Platform yang bisa dipilih di modal "Hubungkan Akun", beserta kemampuannya saat ini */
export const getSocialPlatformsService = async (t: Transaction) => {
  const platforms = await findSocialPlatforms(t);
  return platforms.map((platform) => {
    const oauth = getSocialOAuth(platform.value_param);
    return {
      ...platform.toJSON(),
      // tombol "Hubungkan" (login resmi) tersedia & App ID/secret sudah diisi
      can_connect: Boolean(oauth?.isConfigured()),
      // Luma bisa memposting otomatis ke platform ini (selain itu: unggah manual)
      can_auto_post: getSocialConnection(platform.value_param) !== null,
    };
  });
};

/** Link login resmi platform. state ditandatangani & kedaluwarsa 10 menit, jadi callback tahu siapa yang menghubungkan */
export const startSocialOAuthService = async (
  platform_id: string,
  company_id: string | undefined,
  requester: Requester,
  t: Transaction
) => {
  assertOwner(requester);
  const { owner_id } = await resolveOwnerId(requester, t);
  const branch = await resolveBranch(requester, owner_id, company_id, t);
  const platform = await resolvePlatform(platform_id, t);
  const oauth = getSocialOAuth(platform.value_param);

  if (!oauth) throw new BadRequestError(`Login ${platform.value_param} belum tersedia, tambahkan akun dengan cara tayang manual`);
  if (!oauth.isConfigured()) throw new BadRequestError(`Login ${platform.value_param} belum disiapkan. Hubungi admin Luma.`);

  const state = jwt.sign(
    { uid: requester.user_id, role: requester.role, email: requester.email, pid: platform.id, cid: branch.id } satisfies OAuthState,
    oauthSecret(),
    { expiresIn: OAUTH_STATE_TTL, audience: OAUTH_STATE_AUDIENCE }
  );
  return { url: oauth.authorizeUrl(state, socialOAuthRedirectUri(platform.value_param)) };
};

/**
 * Callback setelah pengguna klik "Izinkan": code ditukar token jangka panjang, lalu setiap akun yang
 * diizinkan (Facebook: setiap Halaman yang dicentang) dites koneksinya dan disimpan. Akun yang sama
 * yang pernah dihubungkan cukup diperbarui tokennya (alur "Hubungkan Ulang"). Gagal di langkah mana
 * pun = throw, controller me-rollback semuanya.
 */
export const completeSocialOAuthService = async (
  platformParam: string,
  code: string | undefined,
  state: string | undefined,
  t: Transaction
) => {
  let payload: OAuthState;
  try {
    payload = jwt.verify(state ?? '', oauthSecret(), { audience: OAUTH_STATE_AUDIENCE }) as OAuthState;
  } catch {
    throw new BadRequestError('Sesi login sudah kedaluwarsa, ulangi dari tombol Hubungkan di Luma');
  }
  if (!code) throw new BadRequestError('Login dibatalkan atau tidak diizinkan');

  const requester: Requester = { user_id: payload.uid, role: payload.role, email: payload.email };
  assertOwner(requester);
  const { owner_id } = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, payload.cid, t);
  const platform = await resolvePlatform(payload.pid, t);
  if (platformKey(platform.value_param) !== platformKey(platformParam)) {
    throw new BadRequestError('Platform login tidak cocok, ulangi dari tombol Hubungkan di Luma');
  }

  const oauth = getSocialOAuth(platform.value_param);
  const connection = getSocialConnection(platform.value_param);
  if (!oauth || !connection) throw new BadRequestError(`Login ${platform.value_param} belum tersedia`);

  const grants = await oauth.exchangeCode(code, socialOAuthRedirectUri(platform.value_param));

  const accountIds: string[] = [];
  // akun yang sudah ada sebelumnya: platform memakai akun yang masih login di browser, bukan akun baru
  let reconnected = 0;
  for (const tokens of grants) {
    const { profile, tokens: verifiedTokens } = await connection.verify(tokens);
    const columns = {
      ...profileColumns(profile),
      ...tokenColumns(verifiedTokens),
      publish_mode: 'api' as const,
      status: 'connected' as const,
      last_error: null,
      last_checked_at: new Date(),
      updated_by: requester.email,
    };

    const existing = await findDuplicateSocialAccount(company_id, platform.id, profile.external_id, null, t);
    if (existing) {
      await updateSocialAccount(existing.id, columns, t);
      accountIds.push(existing.id);
      reconnected += 1;
    } else {
      const created = await createSocialAccount(
        { platform_id: platform.id, ...columns, is_active: true, user_id: requester.user_id, owner_id, company_id, created_by: requester.email },
        t
      );
      accountIds.push(created.id);
    }
  }

  const accounts = await Promise.all(accountIds.map((id) => findSocialAccountById(id, t)));
  return {
    platformName: platform.value_param,
    accounts: accounts.filter((account): account is NonNullable<typeof account> => account !== null),
    /** true = semua akun dari login ini sudah terhubung sebelumnya, tidak ada yang baru */
    allReconnected: reconnected === accountIds.length,
  };
};
