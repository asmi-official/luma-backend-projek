import { randomUUID } from 'crypto';
import { NotFoundError } from '../../utils/app-error';
import type { AnalystAnswer, AnalystChatResult, Requester } from './types';

/**
 * Jawaban yang sedang dikerjakan AI. AI bisa butuh beberapa menit, sedangkan proxy di depan backend memutus request
 * setelah sekitar 90 detik dan HP bisa kehilangan sinyal. Jadi pertanyaan langsung dibalas dengan id, lalu layar
 * menanyakan hasilnya berkala. Cukup di memori: jawaban yang jadi sudah tersimpan di riwayat obrolan.
 */
type Entry = { user_id: string; result: Promise<AnalystChatResult>; settled: boolean };

const KEEP_MS = 10 * 60 * 1000;
const answers = new Map<string, Entry>();

/** Menjalankan pekerjaan di latar belakang; hasil atau error-nya diambil lewat readAnswer */
export const startAnswer = (requester: Requester, work: () => Promise<AnalystChatResult>): string => {
  const id = randomUUID();
  const entry: Entry = { user_id: requester.user_id, result: work(), settled: false };
  answers.set(id, entry);
  const settle = () => {
    entry.settled = true;
    setTimeout(() => answers.delete(id), KEEP_MS).unref();
  };
  entry.result.then(settle, settle);
  return id;
};

/** Error dari AI dilempar di sini, sama seperti bila layar menunggu langsung */
export const readAnswer = async (id: string, requester: Requester): Promise<AnalystAnswer> => {
  const entry = answers.get(id);
  if (!entry || entry.user_id !== requester.user_id) {
    throw new NotFoundError('Jawaban tidak ditemukan. Cek di Riwayat, atau kirim ulang pertanyaannya');
  }
  return entry.settled ? { status: 'done', ...(await entry.result) } : { status: 'processing' };
};
