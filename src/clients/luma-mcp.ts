import axios from 'axios';
import type { IncomingHttpHeaders } from 'http';
import { AppError } from '../utils/app-error';
import logger from '../config/logger';
import { lumaContextHeaders, type LumaContext } from './middleware-ai';

const REQUEST_TIMEOUT_MS = 60_000;

const getConfig = () => {
  const url = process.env.LUMA_MCP_URL?.trim();
  const apiKey = process.env.LUMA_MCP_API_KEY?.trim();
  // tanpa konteks yang ditandatangani, luma-mcp tidak tahu usaha siapa yang bertanya
  const canSign = process.env.LUMA_CONTEXT_SECRET?.trim() && process.env.LUMA_APP_ENV?.trim();
  return url && apiKey && canSign ? { url, apiKey } : null;
};

export const isLumaMcpConfigured = (): boolean => getConfig() !== null;

export interface LumaMcpReply {
  status: number;
  contentType: string | undefined;
  body: string;
}

const unavailable = () => new AppError('Data Luma sedang tidak bisa dibaca. Coba lagi sebentar lagi.', 502);

/**
 * Meneruskan satu pesan MCP dari AI milik user ke luma-mcp, memakai key backend dan usaha yang sudah dikenali.
 * Dari header pengirim hanya header protokol (mcp-*) yang ikut: key-nya dan klaim usaha apa pun dibuang.
 */
export const forwardToLumaMcp = async (message: unknown, headers: IncomingHttpHeaders, context: LumaContext): Promise<LumaMcpReply> => {
  const config = getConfig();
  if (!config) throw new AppError('Luma MCP belum disiapkan di server ini', 503);

  const protocolHeaders = Object.fromEntries(Object.entries(headers).filter(([name]) => name.startsWith('mcp-')));
  const res = await axios
    .post<string>(config.url, JSON.stringify(message), {
      headers: {
        ...protocolHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'X-Api-Key': config.apiKey,
        ...lumaContextHeaders(context),
      },
      timeout: REQUEST_TIMEOUT_MS,
      responseType: 'text',
      transformResponse: (body: string) => body,
      validateStatus: () => true,
    })
    .catch((err: Error) => {
      logger.error(`luma-mcp tidak menjawab: ${err.message}`);
      throw unavailable();
    });

  // 401 dari luma-mcp berarti key backend yang salah. Kalau diteruskan, aplikasi AI mengira loginnya yang habis
  if (res.status === 401 || res.status >= 500) {
    logger.error(`luma-mcp menolak permintaan backend: HTTP ${res.status}`);
    throw unavailable();
  }
  return { status: res.status, contentType: res.headers['content-type'] as string | undefined, body: res.data };
};
