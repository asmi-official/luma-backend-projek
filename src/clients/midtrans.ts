import axios, { AxiosError } from 'axios';
import type { PaymentProof } from '../services/transactions/model';
import { AppError, BadRequestError, InternalServerError, NotFoundError } from '../utils/app-error';

const REQUEST_TIMEOUT_MS = 10000;

// base url diatur lewat MIDTRANS_BASE_URL di .env.
// sandbox: https://api.sandbox.midtrans.com | production: https://api.midtrans.com
const getBaseUrl = (): string => {
  const baseUrl = process.env.MIDTRANS_BASE_URL?.trim();

  if (!baseUrl) {
    throw new InternalServerError('MIDTRANS_BASE_URL belum diatur di .env');
  }

  return baseUrl.replace(/\/+$/, '');
};

// Midtrans memakai HTTP Basic Auth: server key sebagai username, password kosong
const buildAuthHeader = (serverKey: string): string =>
  `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;

/**
 * Tes kredensial dengan memanggil endpoint status transaksi memakai order id dummy.
 *
 * Yang dinilai adalah STATUS CODE-nya, bukan isi response:
 * - 401 → server key salah / tidak dikenali
 * - 404 → server key VALID, transaksi dummy-nya saja yang tidak ada (ini yang diharapkan)
 *
 * Endpoint ini dipilih karena read-only — tidak membuat transaksi apa pun di akun user.
 */
export const verifyMidtransCredential = async (serverKey: string): Promise<void> => {
  const dummyOrderId = `luma-conn-test-${Date.now()}`;
  const url = `${getBaseUrl()}/v2/${dummyOrderId}/status`;

  try {
    await axios.get(url, {
      headers: {
        Authorization: buildAuthHeader(serverKey),
        Accept: 'application/json',
      },
      timeout: REQUEST_TIMEOUT_MS,
      // 404 ikut dianggap sukses: artinya auth lolos, hanya order id-nya tidak ada
      validateStatus: (status) => status === 404 || (status >= 200 && status < 300),
    });
  } catch (err) {
    const axiosErr = err as AxiosError;

    if (axiosErr.response) {
      const status = axiosErr.response.status;

      if (status === 401) {
        throw new BadRequestError('Credential Midtrans tidak valid', [
          { field: 'server_key', message: 'Server Key ditolak Midtrans, periksa kembali credential Anda' },
        ]);
      }

      if (status === 403) {
        throw new BadRequestError('Credential Midtrans tidak memiliki akses', [
          {
            field: 'server_key',
            message: 'Server Key ditolak Midtrans (403). Pastikan environment dan akun Anda sudah aktif',
          },
        ]);
      }

      throw new InternalServerError(`Midtrans menolak permintaan verifikasi (HTTP ${status})`);
    }

    // tidak ada response: timeout, DNS gagal, atau tidak ada koneksi internet
    if (axiosErr.code === 'ECONNABORTED') {
      throw new InternalServerError('Koneksi ke Midtrans timeout, silakan coba lagi');
    }

    throw new InternalServerError('Tidak dapat terhubung ke Midtrans, periksa koneksi internet server');
  }
};

export interface MidtransPayment {
  /** closed = kedaluwarsa, dibatalkan, atau ditolak */
  status: 'pending' | 'paid' | 'closed';
  paid_at: Date;
  proof: PaymentProof;
}

export interface MidtransQris {
  qr_url: string;
  expires_at: Date;
}

/** Bank yang nomor VA-nya bisa diminta; `min` = batas terkecil dari banknya */
export const VA_BANKS = {
  bca: { label: 'BCA', min: 10_000 },
  bni: { label: 'BNI', min: 1 },
  bri: { label: 'BRI', min: 1 },
  mandiri: { label: 'Mandiri', min: 1 },
  permata: { label: 'Permata', min: 1 },
  cimb: { label: 'CIMB Niaga', min: 1 },
} as const;
export type VaBank = keyof typeof VA_BANKS;
export const isVaBank = (value: unknown): value is VaBank => typeof value === 'string' && Object.keys(VA_BANKS).includes(value);

export interface MidtransVa {
  bank: VaBank;
  va_number: string;
  /** Hanya Mandiri (Bill Payment) */
  biller_code: string | null;
  expires_at: Date;
  proof: PaymentProof;
}

interface MidtransTransaction {
  status_code?: string;
  status_message?: string;
  validation_messages?: string[];
  transaction_status?: string;
  fraud_status?: string;
  expiry_time?: string;
  settlement_time?: string;
  transaction_id?: string;
  reference_id?: string;
  gross_amount?: string;
  issuer?: string;
  acquirer?: string;
  va_numbers?: { bank: string; va_number: string }[];
  permata_va_number?: string;
  bill_key?: string;
  biller_code?: string;
  actions?: { name: string; url: string }[];
}

// Midtrans menaruh hasil di status_code dalam body, dan HTTP status-nya tidak selalu sama
const request = async (
  method: 'GET' | 'POST',
  path: string,
  serverKey: string,
  data?: unknown,
  headers?: Record<string, string>
): Promise<{ code: number; body: MidtransTransaction }> => {
  try {
    const res = await axios.request<MidtransTransaction>({
      method,
      url: `${getBaseUrl()}/v2/${path}`,
      data,
      headers: { Authorization: buildAuthHeader(serverKey), Accept: 'application/json', ...headers },
      timeout: REQUEST_TIMEOUT_MS,
      validateStatus: () => true,
    });
    const code = Number(res.data?.status_code) || res.status;
    if (code === 401) {
      throw new BadRequestError('Server Key Midtrans ditolak. Minta Owner memeriksanya di menu Metode Pembayaran');
    }
    return { code, body: res.data ?? {} };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new InternalServerError('Tidak dapat terhubung ke Midtrans, silakan coba lagi');
  }
};

// QR GoPay/QRIS berlaku 15 menit kalau tidak diatur
const DEFAULT_EXPIRY_MS = 15 * 60 * 1000;

// pelanggan membayar di depan kasir, jadi tidak perlu sampai 24 jam seperti bawaan Midtrans
const VA_EXPIRY_MINUTES = 60;

// waktu dari Midtrans selalu WIB tanpa zona, mis. "2026-12-24 10:15:00"
const parseMidtransTime = (value: string | undefined, fallback: Date): Date => {
  const time = new Date(`${value?.replace(' ', 'T')}+07:00`);
  return Number.isNaN(time.getTime()) ? fallback : time;
};

/** `callbackUrl` dipanggil Midtrans tiap status pembayaran ini berubah, jadi Owner tidak perlu mengaturnya di dashboard Midtrans */
const charge = async (serverKey: string, label: string, data: object, callbackUrl: string | null) => {
  const { code, body } = await request(
    'POST', 'charge', serverKey, data, callbackUrl ? { 'X-Override-Notification': callbackUrl } : undefined
  );
  if (code === 402) throw new BadRequestError(`${label} belum aktif di akun Midtrans Anda. Aktifkan di dashboard Midtrans atau pilih yang lain`);
  const fail = () => {
    const reason = body.validation_messages?.join(', ') || body.status_message || `kode ${code}`;
    return new BadRequestError(`Midtrans tidak bisa membuat ${label}: ${reason}`);
  };
  if (code !== 201) throw fail();
  return { body, fail };
};

export const createMidtransQris = async (
  serverKey: string,
  order_id: string,
  amount: number,
  callbackUrl: string | null
): Promise<MidtransQris> => {
  const { body, fail } = await charge(
    serverKey, 'QRIS', { payment_type: 'qris', transaction_details: { order_id, gross_amount: amount } }, callbackUrl
  );
  const qr_url = body.actions?.find((action) => action.name === 'generate-qr-code')?.url;
  if (!qr_url) throw fail();

  return { qr_url, expires_at: parseMidtransTime(body.expiry_time, new Date(Date.now() + DEFAULT_EXPIRY_MS)) };
};

// tiap bank menaruh nomornya di kolom yang berbeda
const getVaDetails = (body: MidtransTransaction): Pick<PaymentProof, 'bank' | 'va_number' | 'biller_code'> => {
  if (body.bill_key) return { bank: 'mandiri', va_number: body.bill_key, ...(body.biller_code && { biller_code: body.biller_code }) };
  if (body.permata_va_number) return { bank: 'permata', va_number: body.permata_va_number };
  const va = body.va_numbers?.[0];
  return va ? { bank: va.bank, va_number: va.va_number } : {};
};

const toProof = (body: MidtransTransaction): PaymentProof => ({
  provider: 'MIDTRANS',
  transaction_id: body.transaction_id ?? null,
  reference_id: body.reference_id ?? null,
  transaction_status: body.transaction_status ?? 'pending',
  gross_amount: body.gross_amount ?? null,
  issuer: body.issuer ?? null,
  acquirer: body.acquirer ?? null,
  ...getVaDetails(body),
  settlement_time: body.settlement_time ?? null,
});

const getVaCharge = (bank: VaBank): object => {
  switch (bank) {
    case 'mandiri':
      return { payment_type: 'echannel', echannel: { bill_info1: 'Pembayaran:', bill_info2: 'Pesanan Kasir' } };
    case 'permata':
      return { payment_type: 'permata' };
    default:
      return { payment_type: 'bank_transfer', bank_transfer: { bank } };
  }
};

/** Meminta nomor Virtual Account ke Midtrans */
export const createMidtransVa = async (
  serverKey: string,
  order_id: string,
  amount: number,
  bank: VaBank,
  callbackUrl: string | null
): Promise<MidtransVa> => {
  const { body, fail } = await charge(
    serverKey,
    `VA ${VA_BANKS[bank].label}`,
    {
      ...getVaCharge(bank),
      transaction_details: { order_id, gross_amount: amount },
      custom_expiry: { expiry_duration: VA_EXPIRY_MINUTES, unit: 'minute' },
    },
    callbackUrl
  );
  const proof = toProof(body);
  if (!proof.va_number) throw fail();

  return {
    bank,
    va_number: proof.va_number,
    biller_code: proof.biller_code ?? null,
    expires_at: parseMidtransTime(body.expiry_time, new Date(Date.now() + VA_EXPIRY_MINUTES * 60 * 1000)),
    proof,
  };
};

const getPaymentStatus = ({ transaction_status, fraud_status }: MidtransTransaction): MidtransPayment['status'] => {
  switch (transaction_status) {
    case 'settlement':
    case 'capture':
      return !fraud_status || fraud_status === 'accept' ? 'paid' : 'pending';
    case 'pending':
      return 'pending';
    default:
      return 'closed';
  }
};

/** Status pembayaran beserta buktinya, langsung dari Midtrans */
export const getMidtransPayment = async (serverKey: string, order_id: string): Promise<MidtransPayment> => {
  const { code, body } = await request('GET', `${order_id}/status`, serverKey);
  if (code === 404) throw new NotFoundError('Pembayaran tidak ditemukan di Midtrans');
  if (!body.transaction_status) {
    throw new InternalServerError('Midtrans tidak memberikan status pembayaran, silakan coba lagi');
  }

  return {
    status: getPaymentStatus(body),
    paid_at: parseMidtransTime(body.settlement_time, new Date()),
    proof: toProof(body),
  };
};

/** Menutup QR atau nomor VA */
// hanya transaksi yang belum dibayar yang bisa ditutup; yang sudah dibayar ditolak Midtrans (412) dan tetap lunas
export const expireMidtransPayment = async (serverKey: string, order_id: string): Promise<void> => {
  await request('POST', `${order_id}/expire`, serverKey);
};
