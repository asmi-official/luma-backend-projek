import {
  createMidtransEwallet,
  createMidtransQris,
  createMidtransVa,
  EWALLET_MAX,
  EWALLETS,
  QRIS_MAX,
  VA_BANKS,
  type MidtransAccount,
  type MidtransEwallet,
  type MidtransQris,
  type MidtransVa,
} from '../../clients/midtrans';
import { CASH_VALUE_PARAM, EWALLET_VALUE_PARAM, QRIS_VALUE_PARAM, VA_VALUE_PARAM } from '../payment-methods/service';
import { BadRequestError } from '../../utils/app-error';
import type { PaymentProof } from './model';
import type { PaymentChoice } from './validation';

/** Pembayaran yang menunggu uangnya lewat Midtrans */
export type OnlinePayment = Exclude<PaymentChoice, { method: typeof CASH_VALUE_PARAM }>;

const getLimits = (payment: OnlinePayment): { label: string; min: number; max: number } => {
  switch (payment.method) {
    case VA_VALUE_PARAM: {
      const { label, min, max } = VA_BANKS[payment.bank];
      return { label: `VA ${label}`, min, max };
    }
    case EWALLET_VALUE_PARAM:
      return { label: EWALLETS[payment.ewallet], min: 1, max: EWALLET_MAX[payment.ewallet] };
    case QRIS_VALUE_PARAM:
      return { label: 'QRIS', min: 1, max: QRIS_MAX };
  }
};

export const assertPayableAmount = (payment: OnlinePayment, total: number): void => {
  if (total < 1) throw new BadRequestError('Total Rp0 hanya bisa dibayar Tunai');
  const { label, min, max } = getLimits(payment);
  if (total < min) throw new BadRequestError(`${label} minimal Rp${min.toLocaleString('id-ID')}. Pilih bank atau metode lain`);
  if (total > max) throw new BadRequestError(`${label} maksimal Rp${max.toLocaleString('id-ID')}. Pilih bank atau metode lain`);
};

const isWithin = (total: number, { min, max }: { min: number; max: number }): boolean => total >= min && total <= max;

/** Bank dan e-wallet yang bisa menerima pembayaran sebesar `total`; metode yang tidak punya pilihan ikut hilang */
export const getPayableOptions = (methods: string[], total: number) => {
  const banks = Object.entries(VA_BANKS).flatMap(([bank, limits]) => (isWithin(total, limits) ? [bank] : []));
  const ewallets = Object.entries(EWALLET_MAX).flatMap(([ewallet, max]) => (isWithin(total, { min: 1, max }) ? [ewallet] : []));
  const isPayable: Record<string, boolean> = {
    [QRIS_VALUE_PARAM]: isWithin(total, { min: 1, max: QRIS_MAX }),
    [VA_VALUE_PARAM]: banks.length > 0,
    [EWALLET_VALUE_PARAM]: ewallets.length > 0,
  };
  return { methods: methods.filter((method) => isPayable[method]), banks, ewallets };
};

/** Cara membayar yang ditampilkan ke pelanggan, sesuai metodenya */
export interface PaymentReply {
  qris?: Omit<MidtransQris, 'proof'>;
  va?: Omit<MidtransVa, 'proof'>;
  ewallet?: Omit<MidtransEwallet, 'proof'>;
}

interface PaymentRequest {
  account: MidtransAccount;
  transaction_no: string;
  total: number;
  callbackUrl: string | null;
  /** Masa berlaku nomor VA; kosong = sejam, seperti di Kasir */
  va_expiry_minutes?: number;
}

/**
 * Meminta QR, nomor VA, atau tagihan e-wallet ke Midtrans.
 * `proof` disimpan di transaksi, `reply` dikirim ke client supaya pelanggan bisa membayar.
 */
export const requestPayment = async (
  payment: OnlinePayment,
  { account, transaction_no, total, callbackUrl, va_expiry_minutes }: PaymentRequest
): Promise<{ proof: PaymentProof; reply: PaymentReply }> => {
  switch (payment.method) {
    case QRIS_VALUE_PARAM: {
      const { proof, ...qris } = await createMidtransQris(account, transaction_no, total, callbackUrl);
      return { proof, reply: { qris } };
    }
    case VA_VALUE_PARAM: {
      // nomor VA ikut disimpan, supaya masih bisa dilihat di Riwayat Transaksi selama belum dibayar
      const { proof, ...va } = await createMidtransVa(account, transaction_no, total, payment.bank, callbackUrl, va_expiry_minutes);
      return { proof, reply: { va } };
    }
    case EWALLET_VALUE_PARAM: {
      const { proof, ...ewallet } = await createMidtransEwallet(account, transaction_no, total, payment.ewallet, payment.phone, callbackUrl);
      return { proof, reply: { ewallet } };
    }
  }
};

/** Link pembayaran bisa dibuka lagi kapan saja, jadi cara membayarnya ikut disimpan sampai lunas atau kedaluwarsa */
export const withInstructions = (proof: PaymentProof, { qris, va, ewallet }: PaymentReply): PaymentProof => ({
  ...proof,
  request: {
    qr_url: qris?.qr_url ?? ewallet?.qr_url ?? null,
    pay_url: ewallet?.pay_url ?? null,
    expires_at: (qris ?? va ?? ewallet)!.expires_at.toISOString(),
  },
});

/** Cara membayar untuk halaman pelanggan; data Midtrans usaha yang lain tidak ikut */
export const toPublicPayment = (method: string | null, proof: PaymentProof | null) => {
  const { bank, va_number, biller_code, issuer, request } = proof ?? {};
  return {
    method,
    issuer: issuer ?? null,
    bank: bank ?? null,
    va_number: va_number ?? null,
    biller_code: biller_code ?? null,
    qr_url: request?.qr_url ?? null,
    pay_url: request?.pay_url ?? null,
    expires_at: request?.expires_at ?? null,
  };
};
