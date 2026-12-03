import axios, { AxiosError } from 'axios';
import { AppError, BadRequestError } from '../utils/app-error';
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

const REQUEST_TIMEOUT_MS = 15000;

// token Instagram long-lived berlaku 60 hari dan bisa diperpanjang setelah berumur 24 jam
const INSTAGRAM_TOKEN_DAYS = 60;

const graphVersion = () => process.env.META_GRAPH_VERSION?.trim() || 'v21.0';
const facebookUrl = (path: string) => `https://graph.facebook.com/${graphVersion()}${path}`;
const instagramUrl = (path: string) => `https://graph.instagram.com/${graphVersion()}${path}`;

const appCredentials = (): { appId: string; appSecret: string } | null => {
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  return appId && appSecret ? { appId, appSecret } : null;
};

interface MetaErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number; type?: string };
}

// error dari Meta diterjemahkan: token ditolak = 400 di field access_token, sisanya 502
const toAppError = (err: unknown, platform: 'Facebook' | 'Instagram'): AppError => {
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
  return new AppError(`Tidak dapat terhubung ke ${platform}, periksa koneksi internet server`, 502);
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

export const instagram: SocialConnection = {
  async verify(tokens) {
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
    try {
      const { data } = await axios.get<{ access_token: string; expires_in: number }>(
        'https://graph.instagram.com/refresh_access_token',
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

// izin yang diminta: baca profil akun bisnis & memposting konten
const INSTAGRAM_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish'];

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
  const axiosErr = err as AxiosError<InstagramOAuthError>;
  const body = axiosErr.response?.data;
  const message = body?.error_message ?? body?.error?.message;
  if (message) return new BadRequestError('Login Instagram gagal', [{ field: 'code', message: `Instagram: ${message}` }]);
  if (axiosErr.code === 'ECONNABORTED') return new AppError('Instagram tidak merespons, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke Instagram, periksa koneksi internet server', 502);
};

export const instagramOAuth: SocialOAuth = {
  isConfigured: () => instagramAppCredentials() !== null,

  authorizeUrl(state, redirectUri) {
    const app = instagramAppCredentials();
    if (!app) throw new AppError('INSTAGRAM_APP_ID dan INSTAGRAM_APP_SECRET belum diisi', 500);

    const url = new URL('https://www.instagram.com/oauth/authorize');
    url.searchParams.set('client_id', app.appId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', INSTAGRAM_SCOPES.join(','));
    url.searchParams.set('state', state);
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const app = instagramAppCredentials();
    if (!app) throw new AppError('INSTAGRAM_APP_ID dan INSTAGRAM_APP_SECRET belum diisi', 500);

    // 1. code → token jangka pendek (1 jam). Instagram kadang menambahkan "#_" di akhir code
    let shortLived: string;
    try {
      const { data } = await axios.post<{ access_token?: string; data?: { access_token?: string }[] }>(
        'https://api.instagram.com/oauth/access_token',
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
        'https://graph.instagram.com/access_token',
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

// izin untuk melihat Halaman milik pengguna, membaca, dan memposting atas nama Halaman
const FACEBOOK_SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];

interface FacebookAccountsResponse {
  data?: { id: string; name: string; access_token?: string }[];
  paging?: { next?: string };
}

export const facebookOAuth: SocialOAuth = {
  isConfigured: () => appCredentials() !== null,

  authorizeUrl(state, redirectUri) {
    const app = appCredentials();
    if (!app) throw new AppError('META_APP_ID dan META_APP_SECRET belum diisi', 500);

    // di dialog ini pengguna juga mencentang Halaman mana yang boleh diakses Luma
    const url = new URL(`https://www.facebook.com/${graphVersion()}/dialog/oauth`);
    url.searchParams.set('client_id', app.appId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', FACEBOOK_SCOPES.join(','));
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

      const withTokens = pages.filter((page) => page.access_token);
      if (withTokens.length === 0) {
        throw new BadRequestError('Login Facebook gagal', [
          { field: 'code', message: 'Tidak ada Halaman Facebook yang diizinkan. Ulangi dan centang minimal satu Halaman.' },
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

