import axios, { AxiosError } from 'axios';
import { AppError, BadRequestError } from '../utils/app-error';
import type { SocialConnection, SocialOAuth } from './social-media';

/**
 * Client TikTok (Login Kit + Content Posting API) untuk akun sosial media pemasaran.
 *
 * Access token TikTok hanya berlaku 24 jam dan diperpanjang memakai refresh token (berlaku 365 hari),
 * yang butuh TIKTOK_CLIENT_KEY & TIKTOK_CLIENT_SECRET dari aplikasi di developers.tiktok.com.
 */

const REQUEST_TIMEOUT_MS = 15000;
const ACCESS_TOKEN_HOURS = 24;
const BASE_URL = 'https://open.tiktokapis.com/v2';

// field dasar yang boleh dibaca dengan izin user.info.basic
const USER_FIELDS = 'open_id,union_id,avatar_url,display_name';

const clientCredentials = (): { clientKey: string; clientSecret: string } | null => {
  const clientKey = process.env.TIKTOK_CLIENT_KEY?.trim();
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  return clientKey && clientSecret ? { clientKey, clientSecret } : null;
};

interface TikTokApiError {
  code?: string;
  message?: string;
}

interface TikTokUserResponse {
  data?: { user?: { open_id?: string; union_id?: string; avatar_url?: string; display_name?: string } };
  error?: TikTokApiError;
}

interface TikTokTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

const tokenRejected = (message: string, field = 'access_token') =>
  new BadRequestError('Koneksi akun gagal', [{ field, message: `TikTok menolak token: ${message}` }]);

const networkError = (err: unknown): AppError => {
  const axiosErr = err as AxiosError;
  if (axiosErr.code === 'ECONNABORTED') return new AppError('TikTok tidak merespons, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke TikTok, periksa koneksi internet server', 502);
};

export const tiktok: SocialConnection = {
  async verify(tokens) {
    let body: TikTokUserResponse;
    try {
      const { data } = await axios.get<TikTokUserResponse>(`${BASE_URL}/user/info/`, {
        params: { fields: USER_FIELDS },
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        timeout: REQUEST_TIMEOUT_MS,
        // TikTok membawa detail error di body, termasuk untuk status 4xx
        validateStatus: () => true,
      });
      body = data;
    } catch (err) {
      throw networkError(err);
    }

    const user = body.data?.user;
    if (body.error?.code && body.error.code !== 'ok') throw tokenRejected(body.error.message || body.error.code);
    if (!user?.open_id) throw tokenRejected('profil akun tidak bisa dibaca');

    return {
      profile: {
        external_id: user.open_id,
        account_name: user.display_name || 'TikTok',
        username: null,
        avatar_url: user.avatar_url ?? null,
      },
      // /user/info tidak memberi tahu masa berlaku: kalau belum diketahui, dianggap baru dibuat (24 jam)
      tokens: { ...tokens, expires_at: tokens.expires_at ?? new Date(Date.now() + ACCESS_TOKEN_HOURS * 60 * 60 * 1000) },
    };
  },

  canRefresh: () => clientCredentials() !== null,

  async refresh(tokens) {
    const client = clientCredentials();
    if (!client) throw new AppError('TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET belum diisi, token TikTok tidak bisa diperpanjang', 500);
    if (!tokens.refresh_token) throw tokenRejected('refresh token tidak ada, hubungkan ulang akun', 'refresh_token');

    let body: TikTokTokenResponse;
    try {
      const { data } = await axios.post<TikTokTokenResponse>(
        `${BASE_URL}/oauth/token/`,
        new URLSearchParams({
          client_key: client.clientKey,
          client_secret: client.clientSecret,
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: REQUEST_TIMEOUT_MS,
          validateStatus: () => true,
        }
      );
      body = data;
    } catch (err) {
      throw networkError(err);
    }

    if (body.error || !body.access_token) {
      throw tokenRejected(body.error_description || body.error || 'refresh token ditolak', 'refresh_token');
    }

    return {
      access_token: body.access_token,
      refresh_token: body.refresh_token ?? tokens.refresh_token,
      expires_at: body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null,
      scopes: body.scope ?? tokens.scopes,
    };
  },
};

// ---------- TikTok: login resmi (Login Kit for Web) ----------

// profil dasar + izin mengunggah & memposting video (Content Posting API)
const TIKTOK_SCOPES = ['user.info.basic', 'video.upload', 'video.publish'];

export const tiktokOAuth: SocialOAuth = {
  isConfigured: () => clientCredentials() !== null,

  authorizeUrl(state, redirectUri) {
    const client = clientCredentials();
    if (!client) throw new AppError('TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET belum diisi', 500);

    const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
    url.searchParams.set('client_key', client.clientKey);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const client = clientCredentials();
    if (!client) throw new AppError('TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET belum diisi', 500);

    let body: TikTokTokenResponse;
    try {
      const { data } = await axios.post<TikTokTokenResponse>(
        `${BASE_URL}/oauth/token/`,
        new URLSearchParams({
          client_key: client.clientKey,
          client_secret: client.clientSecret,
          code: decodeURIComponent(code),
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: REQUEST_TIMEOUT_MS,
          validateStatus: () => true,
        }
      );
      body = data;
    } catch (err) {
      throw networkError(err);
    }

    if (body.error || !body.access_token) {
      throw new BadRequestError('Login TikTok gagal', [
        { field: 'code', message: `TikTok: ${body.error_description || body.error || 'token tidak diterima'}` },
      ]);
    }

    return [
      {
        access_token: body.access_token,
        refresh_token: body.refresh_token ?? null,
        expires_at: body.expires_in ? new Date(Date.now() + body.expires_in * 1000) : null,
        scopes: body.scope ?? TIKTOK_SCOPES.join(','),
      },
    ];
  },
};

