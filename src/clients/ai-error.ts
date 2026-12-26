import type { AxiosError } from 'axios';
import logger from '../config/logger';
import { AppError } from '../utils/app-error';

/**
 * Kegagalan AI yang bukan salah pertanyaannya. `code` ikut dikirim ke layar supaya owner tahu apakah AI-nya limit,
 * terlalu lama, atau sedang gangguan; pesan asli penyedia AI (teknis, berbahasa Inggris) hanya masuk log.
 */
export type AIErrorCode = 'ai_limit' | 'ai_timeout' | 'ai_unavailable' | 'ai_trial_used';

// 503, bukan 502 atau 504: Cloudflare mengganti isi balasan 502 dan 504 dengan halamannya sendiri, sehingga pesan dan
// `code` ini tidak sampai ke layar
const ERRORS: Record<AIErrorCode, { message: string; status: number }> = {
  ai_limit: { message: 'Batas pemakaian AI sedang habis. Silakan coba beberapa saat lagi.', status: 429 },
  ai_timeout: { message: 'AI terlalu lama menjawab. Silakan coba beberapa saat lagi.', status: 503 },
  ai_unavailable: { message: 'AI sedang tidak bisa dipakai. Silakan coba beberapa saat lagi.', status: 503 },
  // jatah 9Router bawaan Luma habis dan usaha ini belum punya akun AI sendiri (services/ai-connector/trial.ts)
  ai_trial_used: { message: 'Jatah coba AI gratis sudah habis. Sambungkan akun AI Anda untuk melanjutkan.', status: 402 },
};

export class AIError extends AppError {
  public override code: AIErrorCode;

  constructor(code: AIErrorCode, message = ERRORS[code].message) {
    super(message, ERRORS[code].status);
    this.code = code;
  }
}

// 9Router dan middleware kadang membungkus limit penyedia AI dalam status 400 atau 5xx, jadi isi pesannya ikut dibaca.
// "limitnya habis" sengaja tidak dikenali: middleware memakainya juga untuk usaha yang belum punya akun AI sendiri
const LIMIT = /rate.?limit|usage.?limit|quota|kuota|too many requests|resource.?exhausted|insufficient.{0,20}(credit|balance)|limit akun habis|[[(]429[\])]/i;
const PROVIDER_PROBLEM = /server_error|upstream request failed|model.{0,8}(unavailable|not.?(available|found))|no active credentials|overloaded/i;

const LOG_CHARS = 300;

/** Jenis kegagalan dari jawaban middleware; null bila permintaannya sendiri yang ditolak (mis. terlalu panjang) */
export const classifyAIFailure = (status: number, message: string): AIErrorCode | null => {
  if (status === 429 || status === 402 || LIMIT.test(message)) return 'ai_limit';
  if (status === 504) return 'ai_timeout';
  if (status >= 500 || status === 403 || PROVIDER_PROBLEM.test(message)) return 'ai_unavailable';
  return null;
};

/** null = bukan kegagalan AI, pemanggil memakai pesan aslinya */
export const toAIError = (err: AxiosError, message: string): AIError | null => {
  const status = err.response?.status;
  const code = status ? classifyAIFailure(status, message) : err.code === 'ECONNABORTED' ? 'ai_timeout' : 'ai_unavailable';
  if (code) logger.warn(`AI gagal menjawab (${code}, ${status ?? err.code}): ${message.slice(0, LOG_CHARS)}`);
  return code && new AIError(code);
};
