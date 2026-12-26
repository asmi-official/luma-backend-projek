import axios, { AxiosError } from 'axios';
import { AppError } from '../utils/app-error';

/**
 * Memanggil tugas terjadwal Claude milik Owner lewat pemicu API-nya. Satu panggilan = satu sesi Claude baru yang
 * membuka Luma lewat konektornya sendiri. https://code.claude.com/docs/en/routines
 */

const REQUEST_TIMEOUT_MS = 30_000;
// fiturnya masih pratinjau: bentuk permintaannya dikunci ke versi ini
const BETA_VERSION = 'experimental-cc-routine-2026-04-01';
const API_VERSION = '2023-06-01';
const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/(trig_[A-Za-z0-9]{1,80})\/fire\/?$/;

const baseUrl = () => process.env.CLAUDE_API_URL?.trim() || 'https://api.anthropic.com';

/** Hanya id-nya yang disimpan, jadi Luma tidak bisa diarahkan memanggil alamat lain */
export const routineIdOf = (fireUrl: string): string | null => FIRE_URL.exec(fireUrl.trim())?.[1] ?? null;

const reasonOf = (err: unknown): string => {
  const status = err instanceof AxiosError ? err.response?.status : undefined;
  if (status === 401 || status === 403) return 'Token panggilan ditolak Claude. Buat token baru di Claude, lalu simpan lagi di sini.';
  if (status === 404) return 'Tugas di Claude tidak ditemukan. Salin lagi alamat panggilannya.';
  if (status === 429) return 'Batas pemakaian Claude sedang habis.';
  return `Claude tidak bisa dipanggil${status ? ` (HTTP ${status})` : ''}.`;
};

export const fireClaudeRoutine = async (id: string, token: string, text: string): Promise<void> => {
  try {
    await axios.post(
      `${baseUrl()}/v1/claude_code/routines/${id}/fire`,
      { text },
      {
        headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': BETA_VERSION, 'anthropic-version': API_VERSION },
        timeout: REQUEST_TIMEOUT_MS,
      }
    );
  } catch (err) {
    throw new AppError(reasonOf(err), 502);
  }
};
