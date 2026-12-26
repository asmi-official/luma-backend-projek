import axios from 'axios';
import logger from '../config/logger';
import { AppError } from '../utils/app-error';

const REQUEST_TIMEOUT_MS = 60_000;

export interface ApiCall {
  method: string;
  /** alamat di bawah /api, mis. "/products" */
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
}

export interface ApiReply {
  status: number;
  data: unknown;
}

export interface UploadFile {
  name: string;
  mime: string;
  buffer: Buffer;
}

const baseUrl = () => `http://127.0.0.1:${process.env.PORT ?? 3000}/api`;

const send = async (ticket: string, { method, path, query, body }: ApiCall): Promise<ApiReply> => {
  const res = await axios
    .request({
      method,
      url: `${baseUrl()}${path}`,
      params: query,
      data: body,
      headers: { 'X-Api-Key': ticket },
      timeout: REQUEST_TIMEOUT_MS,
      maxBodyLength: Infinity,
      proxy: false,
      validateStatus: () => true,
    })
    .catch((err: Error) => {
      logger.error(`Luma MCP gagal memanggil API sendiri: ${err.message}`);
      throw new AppError('API Luma sedang tidak menjawab. Coba lagi sebentar lagi.', 502);
    });
  return { status: res.status, data: res.data };
};

/**
 * Memanggil /api backend ini sendiri untuk AI yang tersambung. Lewat HTTP, bukan memanggil service langsung, supaya
 * pemeriksaan izin, validasi, dan batas permintaannya sama persis dengan API integrasi.
 */
export const callLumaApi = (ticket: string, call: ApiCall): Promise<ApiReply> => send(ticket, call);

/** Sama, dengan file (multipart/form-data) */
export const uploadToLumaApi = (ticket: string, path: string, field: string, files: UploadFile[], fields: Record<string, string | string[] | undefined>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) form.append(key, item);
  }
  for (const { name, mime, buffer } of files) form.append(field, new Blob([new Uint8Array(buffer)], { type: mime }), name);
  return send(ticket, { method: 'POST', path, body: form });
};
