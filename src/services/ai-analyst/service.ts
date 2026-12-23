import { chatCompletion, lumaContextToken, type ChatMessage } from '../../clients/middleware-ai';
import { OWNER_ROLE } from '../users/model';
import { BadRequestError, ForbiddenError, InternalServerError } from '../../utils/app-error';
import { withBusinessMiddleware } from '../ai-connector/service';
import type { AnalystChatInput, AnalystChatResult, AnalystMessage, Requester } from './types';

/**
 * Analis AI: Owner bertanya tentang usahanya, AI menjawab dari data usaha itu sendiri.
 *
 *   Luma BE ──/v1 + X-Luma-Context──▶ Middleware AI (skill analis-bisnis-luma) ──▶ luma-mcp (data & pengetahuan Luma)
 *
 * Backend ini yang menentukan usaha dan environment-nya: token X-Luma-Context ditandatangani di sini
 * (LUMA_CONTEXT_SECRET), middleware hanya meneruskannya, dan luma-mcp hanya membuka data usaha di token itu.
 * Data yang dibuka mencakup seluruh usaha, jadi untuk sekarang hanya Owner yang boleh bertanya.
 */

const MAX_MESSAGES = 20;
const MAX_CHARS = 4000;
const CONVERSATION_ID = /^[A-Za-z0-9._:-]{1,100}$/;

// arah umum untuk model; cara kerja rincinya ada di skill analis-bisnis-luma di middleware
const SYSTEM_PROMPT = [
  'Kamu Analis AI di Luma CRM untuk pemilik usaha ini. Jawab dalam bahasa Indonesia yang sederhana.',
  'Untuk angka dan data usaha, selalu pakai tool luma (luma__data_model lalu luma__data_query); jangan mengarang angka.',
  'Untuk cara memakai menu Luma atau arti pesan error, pakai tool pengetahuan luma (mis. luma__search_service_docs).',
  'Penjualan, transaksi kasir, dan omzet belum dicatat di Luma: katakan bila ditanya, dan tawarkan data yang tersedia.',
].join('\n');

const validate = (input: AnalystChatInput): AnalystMessage[] => {
  const messages = Array.isArray(input.messages) ? input.messages : [];
  if (messages.length === 0) {
    throw new BadRequestError('Pertanyaan wajib diisi', [{ field: 'messages', message: 'Kirim minimal satu pesan' }]);
  }
  if (messages.length > MAX_MESSAGES) {
    throw new BadRequestError('Percakapan terlalu panjang', [
      { field: 'messages', message: `Maksimal ${MAX_MESSAGES} pesan; mulai percakapan baru` },
    ]);
  }
  for (const [i, m] of messages.entries()) {
    if ((m?.role !== 'user' && m?.role !== 'assistant') || typeof m.content !== 'string' || !m.content.trim()) {
      throw new BadRequestError('Pesan tidak valid', [{ field: `messages[${i}]`, message: 'role user/assistant dan content teks wajib diisi' }]);
    }
    if (m.content.length > MAX_CHARS) {
      throw new BadRequestError('Pesan terlalu panjang', [{ field: `messages[${i}]`, message: `Maksimal ${MAX_CHARS} karakter` }]);
    }
  }
  if (messages[messages.length - 1].role !== 'user') {
    throw new BadRequestError('Pesan terakhir harus pertanyaan user', [{ field: 'messages', message: 'Pesan terakhir harus dari user' }]);
  }
  if (input.conversation_id !== undefined && !CONVERSATION_ID.test(String(input.conversation_id))) {
    throw new BadRequestError('conversation_id tidak valid', [{ field: 'conversation_id', message: 'Huruf, angka, . _ : -, maks. 100' }]);
  }
  return messages.map((m) => ({ role: m.role, content: m.content.trim() }));
};

export const analystChatService = async (input: AnalystChatInput, requester: Requester): Promise<AnalystChatResult> => {
  if (requester.role !== OWNER_ROLE) {
    throw new ForbiddenError('Analis AI hanya untuk Owner');
  }
  const messages = validate(input);
  const owner_id = requester.user_id; // bisnis seorang Owner = owner_id-nya sendiri
  const context = { ownerId: owner_id, email: requester.email };

  // tanpa konteks yang ditandatangani, middleware tidak menawarkan tool luma dan AI akan menebak: tolak saja
  if (!lumaContextToken(context)) {
    throw new InternalServerError('Analis AI belum dikonfigurasi: isi LUMA_CONTEXT_SECRET dan LUMA_APP_ENV di server');
  }

  const chat: ChatMessage[] = [{ role: 'system', content: SYSTEM_PROMPT }, ...messages];
  const answer = await withBusinessMiddleware(owner_id, requester, (auth) =>
    chatCompletion(auth, chat, { conversationId: input.conversation_id, context })
  );
  return { answer };
};
