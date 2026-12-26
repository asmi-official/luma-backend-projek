import {
  createMidtransEwallet,
  createMidtransQris,
  createMidtransVa,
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

export const assertPayableAmount = (payment: OnlinePayment, total: number): void => {
  if (total < 1) throw new BadRequestError('Total Rp0 hanya bisa dibayar Tunai');
  if (payment.method !== VA_VALUE_PARAM) return;

  const { label, min } = VA_BANKS[payment.bank];
  if (total < min) throw new BadRequestError(`VA ${label} minimal Rp${min.toLocaleString('id-ID')}. Pilih bank atau metode lain`);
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
}

/**
 * Meminta QR, nomor VA, atau tagihan e-wallet ke Midtrans.
 * `proof` disimpan di transaksi, `reply` dikirim ke client supaya pelanggan bisa membayar.
 */
export const requestPayment = async (
  payment: OnlinePayment,
  { account, transaction_no, total, callbackUrl }: PaymentRequest
): Promise<{ proof: PaymentProof; reply: PaymentReply }> => {
  switch (payment.method) {
    case QRIS_VALUE_PARAM: {
      const { proof, ...qris } = await createMidtransQris(account, transaction_no, total, callbackUrl);
      return { proof, reply: { qris } };
    }
    case VA_VALUE_PARAM: {
      // nomor VA ikut disimpan, supaya masih bisa dilihat di Riwayat Transaksi selama belum dibayar
      const { proof, ...va } = await createMidtransVa(account, transaction_no, total, payment.bank, callbackUrl);
      return { proof, reply: { va } };
    }
    case EWALLET_VALUE_PARAM: {
      const { proof, ...ewallet } = await createMidtransEwallet(account, transaction_no, total, payment.ewallet, payment.phone, callbackUrl);
      return { proof, reply: { ewallet } };
    }
  }
};
