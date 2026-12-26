import axios, { AxiosError, type Method } from 'axios';
import { AppError, ConflictError, NotFoundError } from '../utils/app-error';

/**
 * GOWA (github.com/aldinokemal/go-whatsapp-web-multidevice), container di samping backend yang mengirim lewat nomor
 * WhatsApp milik tiap usaha. Satu perangkat per Owner, dengan id Owner sebagai id perangkatnya, jadi Luma tidak
 * menyimpan apa pun tentang sambungannya.
 *
 * Ini klien tidak resmi: pakai hanya untuk pesan yang memang ditunggu penerimanya, karena nomornya bisa diblokir WhatsApp.
 */

const REQUEST_TIMEOUT_MS = 10_000;

interface DeviceStatus {
  is_connected: boolean;
  is_logged_in: boolean;
  /** "628123456789@s.whatsapp.net", kosong selama belum tertaut */
  jid: string;
}

const NOT_FOUND = 'WhatsApp usaha belum terhubung';

const toWhatsappError = (err: unknown): AppError => {
  const { response } = err as AxiosError<{ message?: string }>;
  if (!response || response.status === 401) return new AppError('Layanan WhatsApp Luma sedang tidak bisa dihubungi. Coba lagi nanti', 503);
  if (response.status === 404) return new NotFoundError(NOT_FOUND);
  if (response.status === 409) return new ConflictError('WhatsApp usaha terputus. Hubungkan lagi nomornya');
  if (response.status >= 500) return new AppError('WhatsApp tidak merespons. Coba lagi sebentar lagi', 502);
  return new AppError(`Ditolak WhatsApp: ${response.data?.message ?? 'tidak diketahui'}`, 502);
};

const request = async <T>(method: Method, path: string, data?: object, headers?: Record<string, string>): Promise<T> => {
  const [baseURL, auth] = [process.env.WHATSAPP_GATEWAY_URL?.trim(), process.env.WHATSAPP_GATEWAY_AUTH?.trim()];
  if (!baseURL || !auth) throw new AppError('Pengiriman WhatsApp belum aktif di server', 503);
  try {
    const res = await axios.request<{ results: T }>({
      method, baseURL, url: path, data, timeout: REQUEST_TIMEOUT_MS,
      headers: { Authorization: `Basic ${Buffer.from(auth).toString('base64')}`, ...headers },
    });
    return res.data.results;
  } catch (err) {
    throw toWhatsappError(err);
  }
};

const toInternational = (phone: string): string => phone.replace(/^0/, '62');

/** null = belum pernah dihubungkan */
export const getWhatsappDevice = async (deviceId: string): Promise<DeviceStatus | null> => {
  try {
    return await request<DeviceStatus>('GET', `/devices/${deviceId}/status`);
  } catch (err) {
    if (err instanceof NotFoundError) return null;
    throw err;
  }
};

export const addWhatsappDevice = async (deviceId: string): Promise<void> => {
  await request('POST', '/devices', { device_id: deviceId });
};

/** Kode yang diketik Owner di WhatsApp-nya, pengganti scan QR */
export const getWhatsappPairCode = async (deviceId: string, phone: string): Promise<string> => {
  const { pair_code } = await request<{ pair_code: string }>('POST', `/devices/${deviceId}/login/code`, { phone: toInternational(phone) });
  return pair_code;
};

/** Mengeluarkan Luma dari Perangkat Tertaut dan menghapus data sambungannya */
export const removeWhatsappDevice = async (deviceId: string): Promise<void> => {
  await request('DELETE', `/devices/${deviceId}`);
};

/** `key` yang sama tidak pernah terkirim dua kali */
export const sendWhatsappMessage = async (deviceId: string, phone: string, message: string, key: string): Promise<void> => {
  await request('POST', '/send/message', { phone: toInternational(phone), message }, { 'X-Device-Id': deviceId, 'Idempotency-Key': key });
};
