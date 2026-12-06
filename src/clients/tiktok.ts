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

// alamat API & halaman login TikTok dari .env, tidak ditulis di kode
const env = (name: string): string => {
  const value = process.env[name]?.trim().replace(/\/+$/, '');
  if (!value) throw new AppError(`${name} belum diisi di .env`, 500);
  return value;
};
const apiUrl = (path: string) => `${env('TIKTOK_API_URL')}${path}`;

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
  if (err instanceof AppError) return err; // mis. alamat di .env belum diisi
  const axiosErr = err as AxiosError;
  if (axiosErr.code === 'ECONNABORTED') return new AppError('TikTok tidak merespons, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke TikTok, periksa koneksi internet server', 502);
};

export const tiktok: SocialConnection = {
  async verify(tokens) {
    let body: TikTokUserResponse;
    try {
      const { data } = await axios.get<TikTokUserResponse>(apiUrl('/user/info/'), {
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
        apiUrl('/oauth/token/'),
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

    const url = new URL(`${env('TIKTOK_AUTH_URL')}/`);
    url.searchParams.set('client_key', client.clientKey);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', TIKTOK_SCOPES.join(','));
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    // selalu tampilkan halaman izin: akun yang sudah pernah diizinkan tidak langsung lolos lagi,
    // jadi pengguna melihat akun mana yang dipakai sebelum menambah akun lain
    url.searchParams.set('disable_auto_auth', '1');
    return url.toString();
  },

  async exchangeCode(code, redirectUri) {
    const client = clientCredentials();
    if (!client) throw new AppError('TIKTOK_CLIENT_KEY dan TIKTOK_CLIENT_SECRET belum diisi', 500);

    let body: TikTokTokenResponse;
    try {
      const { data } = await axios.post<TikTokTokenResponse>(
        apiUrl('/oauth/token/'),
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


// ---------- posting konten (jadwal tayang): Content Posting API, Direct Post ----------

/** Hasil posting TikTok: publish_id, dan link post bila TikTok memberikan id post publiknya */
export interface TikTokPost {
  id: string;
  permalink: string | null;
}

interface TikTokEnvelope<T> {
  data?: T;
  error?: TikTokApiError;
}

const UPLOAD_TIMEOUT_MS = 120000;
// TikTok memproses video sebelum tayang: status dicek sampai selesai
const STATUS_POLL_MS = 3000;
const STATUS_MAX_POLLS = 40;

// error posting jadi pesan yang bisa dibaca pemilik bisnis; kode TikTok ikut supaya penyebabnya bisa dicari
const publishFailed = (body: TikTokEnvelope<unknown> | null, fallback: string, step: string) => {
  const code = body?.error?.code && body.error.code !== 'ok' ? ` [${body.error.code}]` : '';
  return new AppError(`TikTok menolak ${step}${code}: ${body?.error?.message || fallback}`, 400);
};

const postJson = async <T>(path: string, accessToken: string, payload: unknown): Promise<TikTokEnvelope<T>> => {
  try {
    const { data } = await axios.post<TikTokEnvelope<T>>(apiUrl(path), payload, {
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    return data;
  } catch (err) {
    throw networkError(err);
  }
};

/**
 * Posting satu video ke akun TikTok (izin video.publish): cek info kreator, minta alamat upload, unggah
 * file sekaligus (satu chunk, video pendek), lalu tunggu TikTok selesai memprosesnya.
 * privacyLevel: aplikasi yang belum diaudit TikTok (sandbox) hanya boleh SELF_ONLY (post privat).
 */
export const publishTikTokVideo = async (input: {
  accessToken: string;
  video: Buffer;
  caption: string;
  privacyLevel: string;
}): Promise<TikTokPost> => {
  const creator = await postJson<{ privacy_level_options?: string[]; max_video_post_duration_sec?: number }>(
    '/post/publish/creator_info/query/',
    input.accessToken,
    {}
  );
  if (creator.error?.code && creator.error.code !== 'ok') throw publishFailed(creator, 'info akun tidak bisa dibaca', 'cek akun');
  const options = creator.data?.privacy_level_options ?? [];
  if (options.length > 0 && !options.includes(input.privacyLevel)) {
    throw new AppError(`Akun TikTok ini tidak mengizinkan privasi ${input.privacyLevel} (pilihan: ${options.join(', ')}). Ubah TIKTOK_POST_PRIVACY`, 400);
  }

  const size = input.video.length;
  const init = await postJson<{ publish_id?: string; upload_url?: string }>('/post/publish/video/init/', input.accessToken, {
    post_info: {
      // judul TikTok maksimal 2200 karakter: caption konten dipakai apa adanya
      title: input.caption.slice(0, 2200),
      privacy_level: input.privacyLevel,
      disable_duet: false,
      disable_comment: false,
      disable_stitch: false,
      video_cover_timestamp_ms: 1000,
    },
    source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: size, total_chunk_count: 1 },
  });
  const publishId = init.data?.publish_id;
  const uploadUrl = init.data?.upload_url;
  if (!publishId || !uploadUrl || (init.error?.code && init.error.code !== 'ok')) throw publishFailed(init, 'upload tidak bisa dimulai', 'posting');

  try {
    const upload = await axios.put(uploadUrl, input.video, {
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(size), 'Content-Range': `bytes 0-${size - 1}/${size}` },
      timeout: UPLOAD_TIMEOUT_MS,
      maxBodyLength: Infinity,
      validateStatus: () => true,
    });
    if (upload.status < 200 || upload.status >= 300) throw new AppError(`TikTok menolak file video (status ${upload.status})`, 400);
  } catch (err) {
    throw networkError(err);
  }

  for (let poll = 0; ; poll += 1) {
    const state = await postJson<{ status?: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] }>(
      '/post/publish/status/fetch/',
      input.accessToken,
      { publish_id: publishId }
    );
    const status = state.data?.status;
    if (status === 'PUBLISH_COMPLETE') {
      // post privat (SELF_ONLY) tidak punya id publik, jadi tanpa link
      const postId = state.data?.publicaly_available_post_id?.[0];
      return { id: postId ? String(postId) : publishId, permalink: postId ? `https://www.tiktok.com/video/${postId}` : null };
    }
    if (status === 'FAILED' || (state.error?.code && state.error.code !== 'ok')) {
      throw publishFailed(state, state.data?.fail_reason ?? 'video gagal diproses', 'video');
    }
    if (poll >= STATUS_MAX_POLLS) throw new AppError('TikTok masih memproses video terlalu lama; cek akun TikTok sebelum mencoba ulang', 504);
    await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_MS));
  }
};
