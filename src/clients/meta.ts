import axios, { AxiosError } from 'axios';
import { AppError, BadRequestError } from '../utils/app-error';
import logger from '../config/logger';
import type { SocialConnection, SocialOAuth, SocialProfile, SocialTokens } from './social-media';

/**
 * Client Meta untuk akun sosial media pemasaran:
 *   - Facebook Page lewat Graph API (graph.facebook.com), token = Page access token
 *   - Instagram lewat "Instagram API with Instagram Login" (graph.instagram.com), token = long-lived user token
 *
 * Yang dipakai hanya token dari login resmi (OAuth), tidak pernah password.
 * META_APP_ID & META_APP_SECRET (opsional) dipakai untuk membaca masa berlaku token Facebook
 * dan menukar token Facebook yang hampir habis. Token Instagram bisa diperpanjang tanpa secret.
 */

export const REQUEST_TIMEOUT_MS = 15000;

// token Instagram long-lived berlaku 60 hari dan bisa diperpanjang setelah berumur 24 jam
const INSTAGRAM_TOKEN_DAYS = 60;

// semua alamat Meta & Instagram diambil dari .env (lihat .env.example), tidak ditulis di kode
const env = (name: string): string => {
  const value = process.env[name]?.trim().replace(/\/+$/, '');
  if (!value) throw new AppError(`${name} belum diisi di .env`, 500);
  return value;
};

const graphVersion = () => env('META_GRAPH_VERSION');
// Graph API Facebook, mis. https://graph.facebook.com/v21.0/me
export const facebookUrl = (path: string) => `${env('META_GRAPH_URL')}/${graphVersion()}${path}`;
// Graph API Instagram (Instagram Login), mis. https://graph.instagram.com/v21.0/me
export const instagramUrl = (path: string) => `${env('INSTAGRAM_GRAPH_URL')}/${graphVersion()}${path}`;
// dialog login Facebook / Login Terpadu, mis. https://www.facebook.com/v21.0/dialog/oauth
const facebookDialogUrl = () => `${env('META_DIALOG_URL')}/${graphVersion()}/dialog/oauth`;

const appCredentials = (): { appId: string; appSecret: string } | null => {
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
};

export interface MetaErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number; type?: string };
}

// error dari Meta diterjemahkan: token ditolak = 400 di field access_token, sisanya 502
export const toAppError = (err: unknown, platform: 'Facebook' | 'Instagram'): AppError => {
  // error dari Luma sendiri (mis. alamat di .env belum diisi) diteruskan apa adanya
  if (err instanceof AppError) return err;
  const axiosErr = err as AxiosError<MetaErrorBody>;
  const metaError = axiosErr.response?.data?.error;

  if (metaError) {
    // 190 = token tidak valid / kedaluwarsa / dicabut, 102 = sesi habis, 10 & 200-299 = izin kurang
    const code = metaError.code ?? 0;
    const isTokenProblem = code === 190 || code === 102 || code === 10 || (code >= 200 && code < 300);
    const message = `${platform} menolak token: ${metaError.message ?? 'tidak diketahui'}`;
    if (isTokenProblem || axiosErr.response?.status === 400 || axiosErr.response?.status === 401) {
      return new BadRequestError('Koneksi akun gagal', [{ field: 'access_token', message }]);
    }
    return new AppError(message, 502);
  }

  if (axiosErr.code === 'ECONNABORTED') return new AppError(`${platform} tidak merespons, silakan coba lagi`, 504);
  // kode jaringan (mis. ECONNRESET, ETIMEDOUT) ikut supaya penyebabnya bisa ditelusuri
  const detail = axiosErr.code ?? (err instanceof Error ? err.message : '');
  return new AppError(`Tidak dapat terhubung ke ${platform}${detail ? ` (${detail})` : ''}, periksa koneksi internet server lalu coba ulang`, 502);
};

// ---------- Facebook Page ----------

interface FacebookPage {
  id: string;
  name: string;
  username?: string;
  category?: string;
  picture?: { data?: { url?: string } };
}

// masa berlaku & izin token dibaca lewat debug_token (butuh app id & secret); tanpa itu = tidak diketahui
const debugFacebookToken = async (accessToken: string): Promise<Pick<SocialTokens, 'expires_at' | 'scopes'>> => {
  const app = appCredentials();
  if (!app) return { expires_at: null, scopes: null };

  try {
    const { data } = await axios.get<{ data?: { expires_at?: number; scopes?: string[] } }>(facebookUrl('/debug_token'), {
      params: { input_token: accessToken, access_token: `${app.appId}|${app.appSecret}` },
      timeout: REQUEST_TIMEOUT_MS,
    });
    const expiresAt = data.data?.expires_at;
    return {
      // 0 = token halaman yang tidak pernah habis
      expires_at: expiresAt ? new Date(expiresAt * 1000) : null,
      scopes: data.data?.scopes?.join(',') ?? null,
    };
  } catch {
    return { expires_at: null, scopes: null };
  }
};

export const facebookPage: SocialConnection = {
  async verify(tokens) {
    let page: FacebookPage;
    try {
      // `category` hanya ada di Halaman: token akun pribadi akan ditolak di sini
      const { data } = await axios.get<FacebookPage>(facebookUrl('/me'), {
        params: { fields: 'id,name,username,category,picture.type(large){url}', access_token: tokens.access_token },
        timeout: REQUEST_TIMEOUT_MS,
      });
      page = data;
    } catch (err) {
      const metaError = (err as AxiosError<MetaErrorBody>).response?.data?.error;
      if (metaError?.code === 100 && metaError.message?.includes('category')) {
        throw new BadRequestError('Koneksi akun gagal', [
          { field: 'access_token', message: 'Token ini milik akun pribadi, bukan Halaman Facebook. Gunakan token Halaman (Page access token).' },
        ]);
      }
      throw toAppError(err, 'Facebook');
    }

    const profile: SocialProfile = {
      external_id: page.id,
      account_name: page.name,
      username: page.username ?? null,
      avatar_url: page.picture?.data?.url ?? null,
    };
    return { profile, tokens: { ...tokens, ...(await debugFacebookToken(tokens.access_token)) } };
  },

  // token Halaman dari token user long-lived tidak pernah habis; yang punya masa berlaku ditukar lewat fb_exchange_token
  canRefresh: () => appCredentials() !== null,

  async refresh(tokens) {
    const app = appCredentials();
    if (!app) throw new AppError('META_APP_ID dan META_APP_SECRET belum diisi, token Facebook tidak bisa diperpanjang', 500);

    try {
      const { data } = await axios.get<{ access_token: string; expires_in?: number }>(facebookUrl('/oauth/access_token'), {
        params: {
          grant_type: 'fb_exchange_token',
          client_id: app.appId,
          client_secret: app.appSecret,
          fb_exchange_token: tokens.access_token,
        },
        timeout: REQUEST_TIMEOUT_MS,
      });
      return {
        access_token: data.access_token,
        refresh_token: null,
        expires_at: data.expires_in ? new Date(Date.now() + data.expires_in * 1000) : null,
        scopes: tokens.scopes,
      };
    } catch (err) {
      throw toAppError(err, 'Facebook');
    }
  },
};

// ---------- Instagram (Instagram Login) ----------

interface InstagramUser {
  id: string;
  user_id?: string;
  username?: string;
  name?: string;
  profile_picture_url?: string;
}

interface InstagramBusinessAccount {
  id: string;
  username?: string;
  name?: string;
  profile_picture_url?: string;
}

/**
 * Akun Instagram ada dua jenis token:
 *   - Login Terpadu Meta (Unified login, config_id): token Facebook + account_id = id akun Instagram Bisnis,
 *     dibaca lewat graph.facebook.com/{id}. Token pengguna-sistem (SUAT) tidak pernah habis
 *   - Instagram Login (cara lama, INSTAGRAM_APP_ID/SECRET): token Instagram sendiri, dibaca lewat graph.instagram.com/me
 */
export const instagram: SocialConnection = {
  async verify(tokens) {
    if (tokens.account_id) {
      let account: InstagramBusinessAccount;
      try {
        const { data } = await axios.get<InstagramBusinessAccount>(facebookUrl(`/${encodeURIComponent(tokens.account_id)}`), {
          params: { fields: 'id,username,name,profile_picture_url', access_token: tokens.access_token },
          timeout: REQUEST_TIMEOUT_MS,
        });
        account = data;
      } catch (err) {
        throw toAppError(err, 'Instagram');
      }
      const profile: SocialProfile = {
        external_id: account.id,
        account_name: account.name || account.username || 'Instagram',
        username: account.username ?? null,
        avatar_url: account.profile_picture_url ?? null,
      };
      // masa berlaku dibaca lewat debug_token (SUAT = tidak pernah habis = null)
      const info = tokens.expires_at ? { expires_at: tokens.expires_at, scopes: tokens.scopes } : await debugFacebookToken(tokens.access_token);
      return { profile, tokens: { ...tokens, expires_at: info.expires_at, scopes: info.scopes ?? tokens.scopes } };
    }

    let user: InstagramUser;
    try {
      const { data } = await axios.get<InstagramUser>(instagramUrl('/me'), {
        params: { fields: 'user_id,username,name,profile_picture_url', access_token: tokens.access_token },
        timeout: REQUEST_TIMEOUT_MS,
      });
      user = data;
    } catch (err) {
      throw toAppError(err, 'Instagram');
    }

    const profile: SocialProfile = {
      // user_id = id akun profesional Instagram, yang dipakai saat memposting
      external_id: user.user_id ?? user.id,
      account_name: user.name || user.username || 'Instagram',
      username: user.username ?? null,
      avatar_url: user.profile_picture_url ?? null,
    };
    // Instagram tidak memberi tahu masa berlaku lewat /me: kalau belum diketahui, dianggap long-lived (60 hari)
    const expires_at = tokens.expires_at ?? new Date(Date.now() + INSTAGRAM_TOKEN_DAYS * 24 * 60 * 60 * 1000);
    return { profile, tokens: { ...tokens, expires_at } };
  },

  canRefresh: () => true,

  async refresh(tokens) {
    // token Facebook (Login Terpadu) yang punya masa berlaku diperpanjang seperti token Facebook lainnya
    if (tokens.account_id) {
      const refreshed = await facebookPage.refresh(tokens);
      return { ...refreshed, account_id: tokens.account_id };
    }
    try {
      const { data } = await axios.get<{ access_token: string; expires_in: number }>(
        `${env('INSTAGRAM_GRAPH_URL')}/refresh_access_token`,
        { params: { grant_type: 'ig_refresh_token', access_token: tokens.access_token }, timeout: REQUEST_TIMEOUT_MS }
      );
      return {
        access_token: data.access_token,
        refresh_token: null,
        expires_at: new Date(Date.now() + data.expires_in * 1000),
        scopes: tokens.scopes,
      };
    } catch (err) {
      throw toAppError(err, 'Instagram');
    }
  },
};

// ---------- Instagram: login resmi (Business Login for Instagram) ----------

// izin yang diminta: baca profil akun bisnis, memposting konten, dan membaca audiensnya
const INSTAGRAM_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish', 'instagram_business_manage_insights'];

// "Instagram app ID/secret" dari produk Instagram di aplikasi Meta (bukan Meta App ID)
const instagramAppCredentials = (): { appId: string; appSecret: string } | null => {
  const appId = process.env.INSTAGRAM_APP_ID?.trim();
  const appSecret = process.env.INSTAGRAM_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
};

interface InstagramOAuthError {
  error_type?: string;
  error_message?: string;
  error?: { message?: string };
}

const instagramOAuthError = (err: unknown): AppError => {
  if (err instanceof AppError) return err;
  const axiosErr = err as AxiosError<InstagramOAuthError>;
  const body = axiosErr.response?.data;
  const message = body?.error_message ?? body?.error?.message;
  if (message) return new BadRequestError('Login Instagram gagal', [{ field: 'code', message: `Instagram: ${message}` }]);
  if (axiosErr.code === 'ECONNABORTED') return new AppError('Instagram tidak merespons, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke Instagram, periksa koneksi internet server', 502);
};

// Configuration ID "Instagram API (Login Terpadu)" dari use case Instagram > API setup with Unified login
const instagramConfigId = (): string | null => process.env.META_INSTAGRAM_CONFIG_ID?.trim() || null;

interface FacebookPagesWithInstagram {
  data?: { id: string; instagram_business_account?: { id: string } }[];
  paging?: { next?: string };
}

/**
 * Login Terpadu: code → token Facebook (pengguna-sistem/pengguna), lalu akun Instagram Bisnis yang diizinkan
 * dicari dari Halaman yang terhubung (butuh izin pages_show_list di konfigurasi). Bila pengguna login dengan
 * akun Instagram sendiri, token-nya dicoba langsung sebagai token Instagram.
 */
const exchangeUnifiedInstagramCode = async (code: string, redirectUri: string): Promise<SocialTokens[]> => {
  const app = appCredentials();
  if (!app) throw new AppError('META_APP_ID dan META_APP_SECRET belum diisi', 500);

  let accessToken: string;
  try {
    const { data } = await axios.get<{ access_token: string }>(facebookUrl('/oauth/access_token'), {
      params: { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code },
      timeout: REQUEST_TIMEOUT_MS,
    });
    accessToken = data.access_token;
  } catch (err) {
    throw toAppError(err, 'Instagram');
  }

  const accountIds = new Set<string>();
  try {
    let next: string | undefined = facebookUrl('/me/accounts');
    let params: Record<string, string> | undefined = { fields: 'id,instagram_business_account{id}', limit: '100', access_token: accessToken };
    while (next) {
      const response: { data: FacebookPagesWithInstagram } = await axios.get<FacebookPagesWithInstagram>(next, {
        params,
        timeout: REQUEST_TIMEOUT_MS,
      });
      for (const page of response.data.data ?? []) {
        if (page.instagram_business_account?.id) accountIds.add(page.instagram_business_account.id);
      }
      next = response.data.paging?.next;
      params = undefined; // link "next" sudah membawa semua parameternya
    }
  } catch {
    // tanpa izin Halaman: lanjut ke cara berikutnya
  }

  // Halaman milik portofolio bisnis tidak muncul di /me/accounts: akun Instagram yang dicentang
  // tercatat langsung di granular_scopes token (izin instagram_*, target_ids = ID akun Instagram Bisnis)
  let tokenInfo = '-';
  if (accountIds.size === 0) {
    try {
      const { data } = await axios.get<{ data?: { type?: string; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(
        facebookUrl('/debug_token'),
        { params: { input_token: accessToken, access_token: `${app.appId}|${app.appSecret}` }, timeout: REQUEST_TIMEOUT_MS }
      );
      for (const grant of data.data?.granular_scopes ?? []) {
        if (grant.scope.startsWith('instagram_')) grant.target_ids?.forEach((id) => accountIds.add(id));
      }
      tokenInfo = `${data.data?.type ?? '-'}, izin ${(data.data?.granular_scopes ?? []).map((grant) => grant.scope).join(',') || '-'}`;
    } catch {
      // lanjut ke cara berikutnya
    }
  }

  // Pengguna yang login dengan akun Instagram saja (tanpa Facebook) mendapat token pengguna-sistem tanpa target_ids.
  // Akun Instagram yang dipilihnya ditugaskan ke pengguna-sistem itu: /me/assigned_instagram_accounts
  if (accountIds.size === 0) {
    try {
      let next: string | undefined = facebookUrl('/me/assigned_instagram_accounts');
      let params: Record<string, string> | undefined = { fields: 'id', limit: '100', access_token: accessToken };
      while (next) {
        const response: { data: { data?: { id: string }[]; paging?: { next?: string } } } = await axios.get(next, {
          params,
          timeout: REQUEST_TIMEOUT_MS,
        });
        response.data.data?.forEach((account) => accountIds.add(account.id));
        next = response.data.paging?.next;
        params = undefined; // link "next" sudah membawa semua parameternya
      }
    } catch {
      // lanjut ke cara berikutnya
    }
  }

  // Cadangan: akun Instagram milik portofolio bisnis yang terhubung ke akun iklan yang dipilih (opsional saat login)
  if (accountIds.size === 0) {
    try {
      const { data } = await axios.get<{ data?: { business?: { owned_instagram_accounts?: { data?: { id: string }[] } } }[] }>(
        facebookUrl('/me/adaccounts'),
        {
          params: { fields: 'business{owned_instagram_accounts{id}}', limit: '100', access_token: accessToken },
          timeout: REQUEST_TIMEOUT_MS,
        }
      );
      for (const adAccount of data.data ?? []) {
        adAccount.business?.owned_instagram_accounts?.data?.forEach((account) => accountIds.add(account.id));
      }
    } catch {
      // lanjut ke percobaan token Instagram di bawah
    }
  }

  if (accountIds.size > 0) {
    const info = await debugFacebookToken(accessToken);
    return [...accountIds].map((account_id) => ({
      access_token: accessToken,
      refresh_token: null,
      expires_at: info.expires_at,
      scopes: info.scopes,
      account_id,
    }));
  }

  // pengguna login dengan akun Instagram (bukan lewat Halaman Facebook): token-nya token Instagram
  try {
    await axios.get(instagramUrl('/me'), { params: { fields: 'user_id', access_token: accessToken }, timeout: REQUEST_TIMEOUT_MS });
    return [{ access_token: accessToken, refresh_token: null, expires_at: null, scopes: null }];
  } catch {
    logger.warn(`[instagram-oauth] akun Instagram tidak ditemukan; token: ${tokenInfo}`);
    throw new BadRequestError('Login Instagram gagal', [
      {
        field: 'code',
        message:
          'Tidak ada akun Instagram Bisnis yang diizinkan. Pastikan akun Instagram-mu akun profesional (Bisnis/Kreator), lalu pilih akun Instagram tersebut saat login.',
      },
    ]);
  }
};

// Instagram Login (INSTAGRAM_APP_ID/SECRET) didahulukan: pengguna login di instagram.com dan selalu kembali ke
// redirect URI. Login Terpadu (Meta App ID/secret + config_id) dipakai bila Instagram Login belum diisi
const usesUnifiedInstagramLogin = () =>
  instagramAppCredentials() === null && instagramConfigId() !== null && appCredentials() !== null;

export const instagramOAuth: SocialOAuth = {
  isConfigured: () => usesUnifiedInstagramLogin() || instagramAppCredentials() !== null,

  authorizeUrl(state, redirectUri) {
    const configId = instagramConfigId();
    const meta = appCredentials();
    if (usesUnifiedInstagramLogin() && configId && meta) {
      const url = new URL(facebookDialogUrl());
      url.searchParams.set('client_id', meta.appId);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('config_id', configId);
      url.searchParams.set('state', state);
      return url.toString();
    }

    const app = instagramAppCredentials();
    if (!app) throw new AppError('META_INSTAGRAM_CONFIG_ID (atau INSTAGRAM_APP_ID dan INSTAGRAM_APP_SECRET) belum diisi', 500);

    const url = new URL(env('INSTAGRAM_OAUTH_URL'));
    url.searchParams.set('client_id', app.appId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', INSTAGRAM_SCOPES.join(','));
    url.searchParams.set('state', state);
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    if (usesUnifiedInstagramLogin()) return exchangeUnifiedInstagramCode(code, redirectUri);

    const app = instagramAppCredentials();
    if (!app) throw new AppError('META_INSTAGRAM_CONFIG_ID (atau INSTAGRAM_APP_ID dan INSTAGRAM_APP_SECRET) belum diisi', 500);

    // 1. code → token jangka pendek (1 jam). Instagram kadang menambahkan "#_" di akhir code
    let shortLived: string;
    try {
      const { data } = await axios.post<{ access_token?: string; data?: { access_token?: string }[] }>(
        env('INSTAGRAM_TOKEN_URL'),
        new URLSearchParams({
          client_id: app.appId,
          client_secret: app.appSecret,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code: code.replace(/#_$/, ''),
        }),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: REQUEST_TIMEOUT_MS }
      );
      const token = data.access_token ?? data.data?.[0]?.access_token;
      if (!token) throw new BadRequestError('Login Instagram gagal', [{ field: 'code', message: 'Instagram tidak mengirim token' }]);
      shortLived = token;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw instagramOAuthError(err);
    }

    // 2. token jangka pendek → long-lived (60 hari), yang lalu diperpanjang worker sebelum habis
    try {
      const { data } = await axios.get<{ access_token: string; expires_in: number }>(
        `${env('INSTAGRAM_GRAPH_URL')}/access_token`,
        {
          params: { grant_type: 'ig_exchange_token', client_secret: app.appSecret, access_token: shortLived },
          timeout: REQUEST_TIMEOUT_MS,
        }
      );
      return [
        {
          access_token: data.access_token,
          refresh_token: null,
          expires_at: new Date(Date.now() + data.expires_in * 1000),
          scopes: INSTAGRAM_SCOPES.join(','),
        },
      ];
    } catch (err) {
      throw instagramOAuthError(err);
    }
  },
};

// ---------- Facebook: login resmi (Facebook Login) → Halaman yang diizinkan ----------

// izin untuk melihat Halaman milik pengguna, membaca, memposting atas nama Halaman, dan membaca audiensnya
const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'read_insights'];

interface FacebookAccountsResponse {
  data?: { id: string; name: string; access_token?: string }[];
  paging?: { next?: string };
}

/**
 * ID Halaman yang dicentang pengguna, dibaca dari granular_scopes token-nya. Dipakai bila /me/accounts kosong:
 * pada Facebook Login for Business, Halaman milik portofolio bisnis sering tidak muncul di sana walau sudah diizinkan
 */
const grantedPageIds = async (userToken: string): Promise<string[]> => {
  const app = appCredentials();
  if (!app) return [];

  const { data } = await axios.get<{
    data?: { type?: string; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] };
  }>(facebookUrl('/debug_token'), {
    params: { input_token: userToken, access_token: `${app.appId}|${app.appSecret}` },
    timeout: REQUEST_TIMEOUT_MS,
  });
  const ids = new Set<string>();
  const pageGrants = (data.data?.granular_scopes ?? []).filter((grant) => FACEBOOK_SCOPES.includes(grant.scope));
  for (const grant of pageGrants) grant.target_ids?.forEach((id) => ids.add(id));

  // diagnosis saat Halaman tidak ditemukan (tanpa token): jenis token, izin yang diberikan/ditolak, dan siapa "me"
  const permissions = await axios
    .get<{ data?: { permission: string; status: string }[] }>(facebookUrl('/me/permissions'), {
      params: { access_token: userToken },
      timeout: REQUEST_TIMEOUT_MS,
    })
    .then(({ data: perms }) => (perms.data ?? []).map((perm) => `${perm.permission}:${perm.status}`).join(', '))
    .catch((err: AxiosError<{ error?: { message?: string } }>) => `gagal (${err.response?.data?.error?.message ?? err.message})`);
  const me = await axios
    .get<{ id: string; name?: string }>(facebookUrl('/me'), { params: { fields: 'id,name', access_token: userToken }, timeout: REQUEST_TIMEOUT_MS })
    .then(({ data: profile }) => `${profile.name ?? '-'} (${profile.id})`)
    .catch((err: AxiosError<{ error?: { message?: string } }>) => `gagal (${err.response?.data?.error?.message ?? err.message})`);
  // tanpa target_ids = pengguna memilih "semua Halaman", jadi tidak ada ID yang bisa diambil satu per satu
  logger.warn(
    `[facebook-oauth] /me/accounts kosong; me: ${me}; jenis token: ${data.data?.type ?? '-'}; izin Halaman: ${
      pageGrants.map((grant) => `${grant.scope}(${grant.target_ids?.length ?? 'semua'})`).join(', ') || 'tidak ada'
    }; scopes: ${data.data?.scopes?.join(',') ?? '-'}; permissions: ${permissions}`
  );
  return [...ids];
};

type FacebookPageWithToken = { id: string; name: string; access_token?: string };

/**
 * Halaman milik / dikelola portofolio bisnis pengguna. Butuh izin business_management di konfigurasi login;
 * tanpa izin itu Meta menolak permintaan ini, dan hasilnya kosong (alasannya dicatat di log)
 */
const businessPages = async (userToken: string): Promise<FacebookPageWithToken[]> => {
  const pageFields = 'id,name,access_token';
  try {
    const { data } = await axios.get<{
      data?: { id: string; owned_pages?: { data?: FacebookPageWithToken[] }; client_pages?: { data?: FacebookPageWithToken[] } }[];
    }>(facebookUrl('/me/businesses'), {
      params: {
        fields: `id,owned_pages.limit(100){${pageFields}},client_pages.limit(100){${pageFields}}`,
        limit: '100',
        access_token: userToken,
      },
      timeout: REQUEST_TIMEOUT_MS,
    });
    const byId = new Map<string, FacebookPageWithToken>();
    for (const business of data.data ?? []) {
      for (const page of [...(business.owned_pages?.data ?? []), ...(business.client_pages?.data ?? [])]) byId.set(page.id, page);
    }
    logger.warn(`[facebook-oauth] portofolio bisnis: ${data.data?.length ?? 0} bisnis, ${byId.size} Halaman`);
    return [...byId.values()];
  } catch (err) {
    const message = (err as AxiosError<{ error?: { message?: string } }>).response?.data?.error?.message ?? String(err);
    logger.warn(`[facebook-oauth] portofolio bisnis tidak bisa dibaca: ${message}`);
    return [];
  }
};

export const facebookOAuth: SocialOAuth = {
  isConfigured: () => appCredentials() !== null,

  authorizeUrl(state, redirectUri) {
    const app = appCredentials();
    if (!app) throw new AppError('META_APP_ID dan META_APP_SECRET belum diisi', 500);

    // di dialog ini pengguna juga mencentang Halaman mana yang boleh diakses Luma
    const url = new URL(facebookDialogUrl());
    url.searchParams.set('client_id', app.appId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    // aplikasi tipe Business memakai Facebook Login for Business: izin diatur di "Konfigurasi" dashboard
    // dan dikirim lewat config_id. Tanpa konfigurasi, izin dikirim langsung lewat scope
    const configId = process.env.META_LOGIN_CONFIG_ID?.trim();
    if (configId) url.searchParams.set('config_id', configId);
    else url.searchParams.set('scope', FACEBOOK_SCOPES.join(','));
    url.searchParams.set('state', state);
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const app = appCredentials();
    if (!app) throw new AppError('META_APP_ID dan META_APP_SECRET belum diisi', 500);

    try {
      // 1. code → token user jangka pendek
      const { data: shortLived } = await axios.get<{ access_token: string }>(facebookUrl('/oauth/access_token'), {
        params: { client_id: app.appId, client_secret: app.appSecret, redirect_uri: redirectUri, code },
        timeout: REQUEST_TIMEOUT_MS,
      });

      // 2. → token user long-lived, supaya token Halaman turunannya tidak pernah habis
      const { data: longLived } = await axios.get<{ access_token: string }>(facebookUrl('/oauth/access_token'), {
        params: {
          grant_type: 'fb_exchange_token',
          client_id: app.appId,
          client_secret: app.appSecret,
          fb_exchange_token: shortLived.access_token,
        },
        timeout: REQUEST_TIMEOUT_MS,
      });

      // 3. Halaman yang dicentang pengguna di dialog, masing-masing dengan token Halamannya sendiri
      const pages: NonNullable<FacebookAccountsResponse['data']> = [];
      let next: string | undefined = facebookUrl('/me/accounts');
      let params: Record<string, string> | undefined = { fields: 'id,name,access_token', limit: '100', access_token: longLived.access_token };
      while (next) {
        const response: { data: FacebookAccountsResponse } = await axios.get<FacebookAccountsResponse>(next, {
          params,
          timeout: REQUEST_TIMEOUT_MS,
        });
        pages.push(...(response.data.data ?? []));
        next = response.data.paging?.next;
        params = undefined; // link "next" sudah membawa semua parameternya
      }

      // Halaman milik portofolio bisnis: ambil satu per satu dari ID yang diizinkan
      if (pages.length === 0) {
        for (const pageId of await grantedPageIds(longLived.access_token)) {
          const { data: page } = await axios.get<{ id: string; name: string; access_token?: string }>(facebookUrl(`/${pageId}`), {
            params: { fields: 'id,name,access_token', access_token: longLived.access_token },
            timeout: REQUEST_TIMEOUT_MS,
          });
          pages.push(page);
        }
      }

      // pilihan "semua Halaman" tidak membawa ID: Halaman portofolio bisnis dibaca lewat bisnisnya (butuh business_management)
      if (pages.length === 0) pages.push(...(await businessPages(longLived.access_token)));

      const withTokens = pages.filter((page) => page.access_token);
      if (withTokens.length === 0) {
        throw new BadRequestError('Login Facebook gagal', [
          {
            field: 'code',
            message:
              'Tidak ada Halaman Facebook yang diizinkan. Pastikan akun ini mengelola Halaman Facebook (bukan hanya profil pribadi), lalu ulangi dan centang minimal satu Halaman.',
          },
        ]);
      }

      return withTokens.map((page) => ({
        access_token: page.access_token!,
        refresh_token: null,
        // token Halaman dari token user long-lived tidak pernah habis; verify() membacanya ulang lewat debug_token
        expires_at: null,
        scopes: FACEBOOK_SCOPES.join(','),
      }));
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw toAppError(err, 'Facebook');
    }
  },
};
