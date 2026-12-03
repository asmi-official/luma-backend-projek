import axios, { AxiosError, type Method } from 'axios';
import { AppError, BadRequestError, InternalServerError } from '../utils/app-error';

/**
 * Client ke Middleware AI (skill, MCP, akun AI Gemini, gambar & video).
 *
 * Setiap bisnis di Luma punya akun middleware sendiri, dipakai lewat secret key (msk_...) yang
 * disimpan terenkripsi per bisnis di database (ai_connector_credentials), jadi akun AI (Gemini),
 * skill, dan memori tidak pernah tercampur antar bisnis dan tidak perlu login lagi. Key-nya:
 *   - milik Owner sendiri: ditempel di AI Connect dari halaman Profil web middleware, sehingga
 *     login Gemini di web middleware & di Luma saling berlaku
 *   - otomatis: bisnis yang belum menempel key didaftarkan Luma sebagai akun middleware baru
 *     (registerMiddlewareAccount), lalu Luma membuat secret key-nya (createMiddlewareSecretKey)
 * Yang umum untuk semua bisnis hanya alamat middleware (MIDDLEWARE_BASE_URL) dan 9Router.
 * Luma tidak menyimpan status login Gemini sendiri; semuanya dibaca dari middleware.
 */

const REQUEST_TIMEOUT_MS = 30000;
// cek / login akun memanggil Gemini langsung, bisa lebih lama dari request biasa
const CHECK_TIMEOUT_MS = 60000;

// dibaca setiap kali dipakai, supaya server tetap bisa jalan walau .env belum diisi
export const getMiddlewareBaseUrl = (): string => {
  const baseUrl = process.env.MIDDLEWARE_BASE_URL?.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new InternalServerError('Luma AI belum disambungkan ke middleware: isi MIDDLEWARE_BASE_URL di .env');
  }
  return baseUrl;
};

export const isMiddlewareConfigured = (): boolean => Boolean(process.env.MIDDLEWARE_BASE_URL?.trim());

/** Cara memanggil middleware: secret key bisnis (X-API-Key), atau token login (hanya untuk membuat key) */
export type MiddlewareAuth = { apiKey: string } | { accessToken: string } | null;

// ---------- bentuk data dari middleware (/api/ai/*) ----------

export type AIAuth = 'browser' | 'api_key';

export interface MiddlewareAIDriver {
  key: string;
  name: string;
  description: string;
  auth: AIAuth;
  text: boolean;
  image: boolean;
  video: boolean;
  note?: string;
  login_url?: string;
  builtin: boolean;
}

export interface MiddlewareAIProvider {
  id: string;
  driver: string;
  name: string;
  enabled: boolean;
  priority: number;
  driver_info: MiddlewareAIDriver;
}

export type MiddlewareAIAccountStatus = 'unchecked' | 'ok' | 'needs_login' | 'error';

export interface MiddlewareAIAccount {
  id: string;
  provider_id: string;
  name: string;
  enabled: boolean;
  priority: number;
  status: MiddlewareAIAccountStatus;
  last_error: string;
  chat_cooldown_until: string | null;
  image_cooldown_until: string | null;
  video_cooldown_until: string | null;
  chats: number;
  images: number;
  videos: number;
  last_used_at: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Login lewat browser di server middleware; layar browser dibuka lewat vnc_path (WebSocket bertiket) */
export interface MiddlewareAILogin {
  id: string;
  vnc_path: string;
  expires_at: string;
  state: 'waiting' | 'saving' | 'saved' | 'failed';
  account?: MiddlewareAIAccount;
  error?: string;
}

export interface StartLoginPayload {
  provider_id?: string;
  account_id?: string;
}

// ---------- request ----------

interface MiddlewareResponse<T> {
  status: string;
  message: string;
  data: T;
  errors?: { field: string; message: string }[];
}

const authHeaders = (auth: MiddlewareAuth): Record<string, string> => {
  if (!auth) return {};
  return 'apiKey' in auth ? { 'X-API-Key': auth.apiKey } : { Authorization: `Bearer ${auth.accessToken}` };
};

const request = async <T>(auth: MiddlewareAuth, method: Method, path: string, body?: unknown, timeout = REQUEST_TIMEOUT_MS): Promise<T> => {
  try {
    const { data } = await axios.request<MiddlewareResponse<T>>({
      method,
      url: `${getMiddlewareBaseUrl()}${path}`,
      data: body,
      timeout,
      headers: { ...authHeaders(auth), Accept: 'application/json' },
    });
    return data.data;
  } catch (err) {
    throw toAppError(err as AxiosError<MiddlewareResponse<unknown>>);
  }
};

// error middleware diterjemahkan supaya pesannya tetap sampai ke user.
// 401 dari middleware TIDAK diteruskan sebagai 401: FE Luma menganggap 401 sebagai
// sesi login Luma habis lalu logout, padahal yang salah secret key middleware bisnis ini
const toAppError = (err: AxiosError<MiddlewareResponse<unknown>>): AppError => {
  if (err.response) {
    const { status, data } = err.response;
    const message = data?.message ?? `Middleware menolak permintaan (HTTP ${status})`;

    // 401 = secret key bisnis ditolak (mis. sudah dihapus di halaman Profil middleware)
    if (status === 401) {
      return new BadRequestError('Secret key middleware ditolak', [
        { field: 'api_key', message: 'Secret key tidak dikenal atau sudah dihapus di middleware. Buat key baru di halaman Profil web middleware, lalu tempel di AI Connect.' },
      ]);
    }
    if (status >= 500) return new AppError(message, 502);
    return new AppError(message, status, data?.errors);
  }

  if (err.code === 'ECONNABORTED') return new AppError('Middleware AI tidak merespons, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke middleware AI, pastikan servernya berjalan', 502);
};

// ---------- akun AI ----------

// ---------- akun middleware otomatis ----------

interface MiddlewareAuthResult {
  access_token: string;
}

/** Daftarkan akun middleware baru (endpoint register biasa); hasilnya token login untuk membuat secret key */
export const registerMiddlewareAccount = (email: string, password: string) =>
  request<MiddlewareAuthResult>(null, 'POST', '/api/auth/register', { email, password });

/** Login akun middleware otomatis, mis. untuk membuat secret key baru bila key lama hilang */
export const loginMiddlewareAccount = (email: string, password: string) =>
  request<MiddlewareAuthResult>(null, 'POST', '/api/auth/login', { email, password });

/** Buat secret key (msk_...) untuk akun yang sedang login; key hanya dikirim sekali ini */
export const createMiddlewareSecretKey = (accessToken: string, name: string) =>
  request<{ key: string; prefix: string }>({ accessToken }, 'POST', '/api/api-keys', { name });

// semua fungsi di bawah dijalankan atas nama satu bisnis: auth = secret key bisnis itu

/** Tes secret key ke middleware sebelum disimpan; key ditolak = BadRequestError di field api_key */
export const verifyMiddlewareKey = (apiKey: string) => request<MiddlewareAIProvider[]>({ apiKey }, 'GET', '/api/ai/providers');

export const listAIProviders = (auth: MiddlewareAuth) => request<MiddlewareAIProvider[]>(auth, 'GET', '/api/ai/providers');

export const listAIAccounts = (auth: MiddlewareAuth) => request<MiddlewareAIAccount[]>(auth, 'GET', '/api/ai/accounts');

export const checkAIAccount = (auth: MiddlewareAuth, id: string) =>
  request<MiddlewareAIAccount>(auth, 'POST', `/api/ai/accounts/${encodeURIComponent(id)}/check`, undefined, CHECK_TIMEOUT_MS);

export const updateAIAccount = (auth: MiddlewareAuth, id: string, input: { enabled?: boolean; name?: string }) =>
  request<MiddlewareAIAccount>(auth, 'PATCH', `/api/ai/accounts/${encodeURIComponent(id)}`, input, CHECK_TIMEOUT_MS);

export const deleteAIAccount = (auth: MiddlewareAuth, id: string) =>
  request<null>(auth, 'DELETE', `/api/ai/accounts/${encodeURIComponent(id)}`);

// ---------- login lewat browser di server middleware ----------

export const getAILoginAvailable = (auth: MiddlewareAuth) => request<{ available: boolean }>(auth, 'GET', '/api/ai/login');

export const startAILogin = (auth: MiddlewareAuth, input: StartLoginPayload) =>
  request<MiddlewareAILogin>(auth, 'POST', '/api/ai/login', input, CHECK_TIMEOUT_MS);

export const getAILogin = (auth: MiddlewareAuth, id: string) =>
  request<MiddlewareAILogin>(auth, 'GET', `/api/ai/login/${encodeURIComponent(id)}`);

export const cancelAILogin = (auth: MiddlewareAuth, id: string) =>
  request<null>(auth, 'DELETE', `/api/ai/login/${encodeURIComponent(id)}`);

/** Alamat WebSocket layar login di middleware untuk tiket ini (dipakai proxy WebSocket Luma) */
export const aiLoginScreenUrl = (ticket: string): URL => {
  const url = new URL(`${getMiddlewareBaseUrl()}/api/ai/login/vnc`);
  url.searchParams.set('ticket', ticket);
  return url;
};
