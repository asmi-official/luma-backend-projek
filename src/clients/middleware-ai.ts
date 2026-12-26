import axios, { AxiosError, type Method } from 'axios';
import jwt from 'jsonwebtoken';
import { AppError, BadRequestError, InternalServerError } from '../utils/app-error';
import { AIError, toAIError } from './ai-error';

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

/** Hubungkan akun lewat API key. Key yang ditolak penyedianya tidak disimpan middleware (400) */
export const createAIAccount = (auth: MiddlewareAuth, input: { provider_id: string; name: string; api_key: string }) =>
  request<MiddlewareAIAccount>(auth, 'POST', '/api/ai/accounts', input, CHECK_TIMEOUT_MS);

export const updateAIAccount = (auth: MiddlewareAuth, id: string, input: { enabled?: boolean; name?: string; api_key?: string }) =>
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

// ---------- konten AI: /v1 lewat middleware (skill, memori, Galeri Gambar) ke 9Router ----------

/**
 * /v1/* memakai 9Router yang sama untuk semua bisnis (NINEROUTER_URL/KEY/MODEL), tetapi tetap dipanggil
 * dengan secret key bisnis, jadi pemakaian & log tercatat per bisnis di middleware.
 * Respons /v1 berformat OpenAI (bukan amplop /api), dan error-nya { error: { message } }.
 */
const routerConfig = () => {
  const url = process.env.NINEROUTER_URL?.trim().replace(/\/+$/, '');
  const key = process.env.NINEROUTER_KEY?.trim();
  const model = process.env.NINEROUTER_MODEL?.trim();
  if (!url || !key || !model) {
    throw new InternalServerError('Luma AI belum disambungkan ke 9Router: isi NINEROUTER_URL, NINEROUTER_KEY, dan NINEROUTER_MODEL di .env');
  }
  return { url, key, model };
};

// pembuatan gambar & analisis referensi bisa beberapa menit
const generationTimeout = () => Number(process.env.MIDDLEWARE_TIMEOUT_MS) || 180000;

interface OpenAIErrorBody {
  error?: { message?: string; type?: string } | string;
  message?: string;
}

const generationMessage = ({ status, data }: NonNullable<AxiosError<OpenAIErrorBody>['response']>): string => {
  const body = data && typeof data === 'object' ? data : {};
  return (typeof body.error === 'string' ? body.error : body.error?.message) ?? body.message ?? `AI menolak permintaan (HTTP ${status})`;
};

const toGenerationError = (err: AxiosError<OpenAIErrorBody>): AppError => {
  if (err.response) {
    const { status } = err.response;
    if (status === 401) return toAppError(err as unknown as AxiosError<MiddlewareResponse<unknown>>);
    return new AppError(`AI: ${generationMessage(err.response)}`, status >= 500 ? 502 : 400);
  }
  if (err.code === 'ECONNABORTED') return new AppError('AI tidak merespons dalam batas waktu, silakan coba lagi', 504);
  return new AppError('Tidak dapat terhubung ke middleware AI, pastikan servernya berjalan', 502);
};

// jenis error middleware saat source "account-only" dan usaha ini belum menghubungkan akun AI
const NO_AI_ACCOUNT = 'no_ai_account';

// chat gagal karena limit atau gangguan: pesannya dibuat mudah dimengerti owner. Gambar dan video tetap memakai
// pesan middleware, karena isinya sudah menjelaskan akun atau model mana yang bermasalah
const toChatError = (err: AxiosError<OpenAIErrorBody>): AppError => {
  if (err.response?.status === 401) return toGenerationError(err);
  const error = err.response?.data?.error;
  if (typeof error === 'object' && error.type === NO_AI_ACCOUNT) return new AIError('ai_trial_used');
  return toAIError(err, err.response ? generationMessage(err.response) : err.message) ?? toGenerationError(err);
};

const generationResponse = async <T>(
  auth: { apiKey: string },
  method: Method,
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
  timeout = generationTimeout(),
  toError = toGenerationError
) => {
  const router = routerConfig();
  try {
    return await axios.request<T>({
      method,
      url: `${getMiddlewareBaseUrl()}${path}`,
      data: body,
      timeout,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      headers: {
        'X-API-Key': auth.apiKey,
        'X-Router-URL': router.url,
        'X-Router-Key': router.key,
        Accept: 'application/json',
        ...extraHeaders,
      },
    });
  } catch (err) {
    throw toError(err as AxiosError<OpenAIErrorBody>);
  }
};

const generationRequest = async <T>(...args: Parameters<typeof generationResponse>) => (await generationResponse<T>(...args)).data;

// ---------- konteks Luma untuk luma-mcp (X-Luma-Context) ----------

/** Siapa yang bertanya: usaha (owner_id) dan email user yang login, dari requester yang sudah diautentikasi */
export interface LumaContext {
  ownerId: string;
  email?: string;
}

const LUMA_CONTEXT_HEADER = 'X-Luma-Context';
const LUMA_CONTEXT_TTL_SECONDS = 300;
const LUMA_APP_ENVS = ['dev', 'uat', 'prod'];

/**
 * Token X-Luma-Context untuk luma-mcp (pengetahuan & data bisnis Luma), dikirim bersama chat ke middleware.
 * Middleware meneruskannya apa adanya ke server MCP "luma" (forward_headers di mcp.json); hanya luma-mcp yang
 * memeriksanya dengan LUMA_CONTEXT_SECRET yang sama. Karena ditandatangani di sini, middleware maupun user tidak
 * bisa meminta data usaha lain. Berlaku 5 menit, lebih lama dari batas tunggu satu chat (ANSWER_TIMEOUT_MS di ai-analyst). Null bila LUMA_CONTEXT_SECRET atau
 * LUMA_APP_ENV belum diisi: chat tetap jalan, hanya tanpa tool luma-mcp.
 */
export const lumaContextToken = (context: LumaContext): string | null => {
  const secret = process.env.LUMA_CONTEXT_SECRET?.trim();
  const env = process.env.LUMA_APP_ENV?.trim();
  if (!secret || !env) return null;
  if (!LUMA_APP_ENVS.includes(env)) throw new InternalServerError('LUMA_APP_ENV harus dev, uat, atau prod');
  if (secret.length < 32) throw new InternalServerError('LUMA_CONTEXT_SECRET minimal 32 karakter');
  return jwt.sign({ owner_id: context.ownerId, env, ...(context.email && { email: context.email }) }, secret, {
    algorithm: 'HS256',
    issuer: 'luma-backend',
    audience: 'luma-mcp',
    expiresIn: LUMA_CONTEXT_TTL_SECONDS,
  });
};

/** Header X-Luma-Context untuk request ke middleware (kosong bila belum dikonfigurasi) */
export const lumaContextHeaders = (context?: LumaContext): Record<string, string> => {
  const token = context ? lumaContextToken(context) : null;
  return token ? { [LUMA_CONTEXT_HEADER]: token } : {};
};

/**
 * Bagian pesan chat: teks, gambar (URL / data URI base64) untuk model yang bisa melihat gambar, atau file
 * (data URI base64) yang isinya dibaca middleware menjadi teks: PDF, Word, Excel, CSV, Markdown, dst.
 */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface ChatOptions {
  conversationId?: string;
  maxTokens?: number;
  tools?: boolean;
  context?: LumaContext;
  timeoutMs?: number;
  /**
   * account-first: akun AI milik usaha dulu, 9Router bawaan Luma sebagai cadangan. account-only: hanya akun AI milik
   * usaha. Kosong: 9Router dulu, akun AI milik usaha sebagai cadangan.
   */
  source?: 'account-first' | 'account-only';
}

// di request: siapa yang menjawab; di respons: "account" bila yang menjawab akun AI milik usaha
const AI_SOURCE_HEADER = 'X-AI-Source';

/**
 * Chat lewat middleware. Middleware memilih skill, context pack, dan catatan memori dari teks pesan user
 * terakhir, jadi teks user sebaiknya berisi permintaan yang sebenarnya. tools: false (tool_choice "none")
 * menahan tool middleware (mis. generate_image) tanpa mematikan skill & memori. context: usaha & user yang
 * bertanya, supaya tool luma-mcp (pengetahuan & data bisnis) bisa dipakai untuk usaha itu saja.
 */
export const chatWithSource = async (
  auth: { apiKey: string },
  messages: ChatMessage[],
  options: ChatOptions = {}
): Promise<{ text: string; byAccount: boolean }> => {
  const { model } = routerConfig();
  const { data, headers } = await generationResponse<{ choices?: { message?: { content?: string | null } }[] }>(
    auth,
    'POST',
    '/v1/chat/completions',
    {
      model,
      messages,
      stream: false,
      ...(options.maxTokens && { max_tokens: options.maxTokens }),
      ...(options.tools === false && { tool_choice: 'none' }),
    },
    {
      ...(options.conversationId && { 'X-Conversation-Id': options.conversationId }),
      ...lumaContextHeaders(options.context),
      ...(options.source && { [AI_SOURCE_HEADER]: options.source }),
    },
    options.timeoutMs,
    toChatError
  );
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new AIError('ai_unavailable', 'AI tidak mengembalikan jawaban');
  return { text, byAccount: headers[AI_SOURCE_HEADER.toLowerCase()] === 'account' };
};

/** chatWithSource untuk pemanggil yang hanya butuh jawabannya */
export const chatCompletion = async (...args: Parameters<typeof chatWithSource>): Promise<string> => (await chatWithSource(...args)).text;

export interface GeneratedImageResult {
  buffer: Buffer;
  mimeType: string;
  /** model yang benar-benar membuat gambar */
  model: string;
}

const IMAGE_SIGNATURES: [string, number[]][] = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46]],
  ['image/gif', [0x47, 0x49, 0x46]],
];

export const detectImageType = (buffer: Buffer): string | null =>
  IMAGE_SIGNATURES.find(([, bytes]) => bytes.every((byte, index) => buffer[index] === byte))?.[0] ?? null;

type ImagesResponse = { model?: string; data?: { b64_json?: string; url?: string }[] };

// gambar dari respons /v1/images/* (base64 atau URL) menjadi buffer
const readGeneratedImage = async (data: ImagesResponse, requestedModel: string): Promise<GeneratedImageResult> => {
  const image = data.data?.[0];
  let buffer: Buffer;
  if (image?.b64_json) {
    buffer = Buffer.from(image.b64_json, 'base64');
  } else if (image?.url) {
    try {
      const response = await axios.get<ArrayBuffer>(image.url, { responseType: 'arraybuffer', timeout: generationTimeout() });
      buffer = Buffer.from(response.data);
    } catch {
      throw new AppError('Gambar hasil AI gagal diunduh', 502);
    }
  } else {
    throw new AppError('AI tidak mengembalikan gambar', 502);
  }

  const mimeType = detectImageType(buffer);
  if (!mimeType) throw new AppError('Data dari layanan gambar bukan gambar', 502);
  return { buffer, mimeType, model: data.model || requestedModel };
};

// middleware mencoba akun Gemini bisnis lalu model cadangan, masing-masing sampai 10 menit; batas yang lebih pendek
// membuang gambar cadangan yang sedang dibuat
const IMAGE_TIMEOUT_MS = 21 * 60 * 1000;

/**
 * Buat satu gambar (POST /v1/images/generations). Middleware memilih model gambar akun bisnis bila model
 * "auto" (model yang menolak dilewati sementara), lalu menyimpan gambarnya ke Galeri Gambar middleware
 * dengan keterangan alt.
 */
export const generateImage = async (
  auth: { apiKey: string },
  input: { prompt: string; size: string; alt: string; model?: string }
): Promise<GeneratedImageResult> => {
  const requestedModel = input.model || 'auto';
  const data = await generationRequest<ImagesResponse>(
    auth,
    'POST',
    '/v1/images/generations',
    {
      model: requestedModel,
      prompt: input.prompt,
      n: 1,
      size: input.size,
      alt: input.alt,
    },
    undefined,
    IMAGE_TIMEOUT_MS
  );
  return readGeneratedImage(data, requestedModel);
};

/** Gambar bahan untuk editImage, mis. foto produk asli */
export interface InputImage {
  buffer: Buffer;
  mimeType: string;
}

/**
 * Buat satu gambar dari prompt + gambar bahan (POST /v1/images/edits), mis. foto produk & logo asli yang
 * harus tampil apa adanya. Middleware mendahulukan akun Gemini bisnis (foto diunggah ke Gemini), lalu model
 * 9Router yang bisa memakai gambar; hasilnya juga tersimpan di Galeri Gambar middleware.
 */
export const editImage = async (
  auth: { apiKey: string },
  input: { prompt: string; size: string; alt: string; images: InputImage[]; model?: string }
): Promise<GeneratedImageResult> => {
  const requestedModel = input.model || 'auto';
  const data = await generationRequest<ImagesResponse>(
    auth,
    'POST',
    '/v1/images/edits',
    {
      model: requestedModel,
      prompt: input.prompt,
      size: input.size,
      alt: input.alt,
      images: input.images.map((image) => `data:${image.mimeType};base64,${image.buffer.toString('base64')}`),
    },
    undefined,
    IMAGE_TIMEOUT_MS
  );
  return readGeneratedImage(data, requestedModel);
};

// satu klip Veo bisa beberapa menit; middleware sendiri menunggu sampai 10 menit
const VIDEO_TIMEOUT_MS = 11 * 60 * 1000;
// middleware hanya membuat satu video sekaligus per akun: yang bentrok ditunggu lalu dicoba lagi
const VIDEO_BUSY_RETRIES = 4;
const VIDEO_BUSY_WAIT_MS = 30000;

/**
 * Buat satu klip video pendek (±8 detik) lewat POST /v1/videos/generations: middleware memakai akun Gemini (Veo)
 * bisnis, melampirkan gambar bahan (mis. foto produk) bila ada, dan menyimpan hasilnya ke Galeri Video. File MP4
 * diunduh dari GET /videos/<file_name> di middleware.
 */
export const generateVideoClip = async (
  auth: { apiKey: string },
  input: { prompt: string; images: InputImage[] }
): Promise<{ buffer: Buffer; model: string }> => {
  const router = routerConfig();
  const body = {
    prompt: input.prompt,
    images: input.images.map((image) => `data:${image.mimeType};base64,${image.buffer.toString('base64')}`),
  };
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { data } = await axios.post<{ model?: string; data?: { file_name?: string }[] }>(
        `${getMiddlewareBaseUrl()}/v1/videos/generations`,
        body,
        {
          timeout: VIDEO_TIMEOUT_MS,
          maxBodyLength: Infinity,
          headers: { 'X-API-Key': auth.apiKey, 'X-Router-URL': router.url, 'X-Router-Key': router.key, Accept: 'application/json' },
        }
      );
      const fileName = data.data?.[0]?.file_name;
      if (!fileName) throw new AppError('AI tidak mengembalikan video', 502);
      const video = await axios.get<ArrayBuffer>(`${getMiddlewareBaseUrl()}/videos/${encodeURIComponent(fileName)}`, {
        responseType: 'arraybuffer',
        timeout: 120000,
        maxContentLength: Infinity,
      });
      return { buffer: Buffer.from(video.data), model: data.model ?? 'video' };
    } catch (err) {
      const axiosErr = err as AxiosError<OpenAIErrorBody>;
      if (axiosErr.response?.status === 409 && attempt < VIDEO_BUSY_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, VIDEO_BUSY_WAIT_MS));
        continue;
      }
      if (err instanceof AppError) throw err;
      throw toGenerationError(axiosErr);
    }
  }
};

// musik Lyria biasanya selesai dalam 1-2 menit; middleware menunggu sampai 5 menit
const MUSIC_TIMEOUT_MS = 6 * 60 * 1000;

/**
 * Buat satu musik instrumental (backsound video) lewat POST /v1/music/generations: middleware memakai akun Gemini
 * (Lyria) bisnis. Hasilnya file audio, atau video MP4 bila Gemini memberi musiknya gambar sampul (ffmpeg hanya
 * memakai suaranya).
 */
export const generateMusic = async (auth: { apiKey: string }, prompt: string): Promise<{ buffer: Buffer; mimeType: string; model: string }> => {
  const router = routerConfig();
  try {
    const { data } = await axios.post<{ model?: string; data?: { b64_json?: string; mime_type?: string }[] }>(
      `${getMiddlewareBaseUrl()}/v1/music/generations`,
      { prompt },
      {
        timeout: MUSIC_TIMEOUT_MS,
        maxContentLength: Infinity,
        headers: { 'X-API-Key': auth.apiKey, 'X-Router-URL': router.url, 'X-Router-Key': router.key, Accept: 'application/json' },
      }
    );
    const music = data.data?.[0];
    if (!music?.b64_json) throw new AppError('AI tidak mengembalikan musik', 502);
    return { buffer: Buffer.from(music.b64_json, 'base64'), mimeType: music.mime_type ?? 'audio/mpeg', model: data.model ?? 'music' };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw toGenerationError(err as AxiosError<OpenAIErrorBody>);
  }
};
