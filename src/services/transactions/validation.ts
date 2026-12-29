import { EWALLETS, isEwallet, isVaBank, VA_BANKS, type Ewallet, type VaBank } from '../../clients/midtrans';
import { CASH_VALUE_PARAM, EWALLET_VALUE_PARAM, QRIS_VALUE_PARAM, VA_VALUE_PARAM } from '../payment-methods/service';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import type { CreateTransactionInput, CustomerOrderState } from './types';

const MAX_ITEMS = 200;
const MAX_QUANTITY = 100_000;

/** Cara bayar yang dipilih, dengan isian yang dibutuhkan tiap metode */
export type PaymentChoice =
  | { method: typeof CASH_VALUE_PARAM; cash_received: number | null }
  | { method: typeof QRIS_VALUE_PARAM }
  | { method: typeof VA_VALUE_PARAM; bank: VaBank }
  | { method: typeof EWALLET_VALUE_PARAM; ewallet: Ewallet; phone: string | null };

/** Nomor HP Indonesia dalam bentuk 08xx, seperti yang diminta OVO */
export const parsePhone = (value: unknown, field: string, label: string): string => {
  const phone = typeof value === 'string' ? value.replace(/[\s-]/g, '').replace(/^\+?62/, '0') : '';
  if (!/^08\d{7,11}$/.test(phone)) throw invalid(field, `${label} wajib diisi, mis. 081234567890`);
  return phone;
};

/** "0812****7890": link pesanan bisa diteruskan ke orang lain, jadi nomornya tidak ditulis utuh */
export const maskPhone = (phone: string): string => `${phone.slice(0, 4)}****${phone.slice(-4)}`;

// batas aman NUMERIC(14,2)
const MAX_CASH = 999_999_999_999;
const MAX_REASON = 200;

const parseCashReceived = (value: unknown): number | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_CASH) {
    throw invalid('cash_received', 'Uang diterima harus angka bulat');
  }
  return value;
};

export const assertEnoughCash = (cash_received: number | null, total: number): void => {
  if (cash_received !== null && cash_received < total) {
    throw invalid('cash_received', `Uang diterima kurang Rp${(total - cash_received).toLocaleString('id-ID')}`);
  }
};

export const parseOrderState = (value: unknown): CustomerOrderState => {
  if (value !== 'open' && value !== 'done') throw invalid('order_state', 'Status pesanan harus open atau done');
  return value;
};

export const parseDelivered = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw invalid('delivered', 'Status pengiriman wajib diisi');
  return value;
};

/** Barang yang dibatalkan masih bisa dijual atau tidak. Aplikasi luar yang belum mengirimnya tetap mengembalikan stok seperti dulu */
export const parseSellable = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (typeof value !== 'boolean') throw invalid('is_sellable', 'Pilih barangnya masih bisa dijual atau tidak');
  return value;
};

export const parseRefundReason = (value: unknown): string => {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason) throw invalid('reason', 'Alasan pembatalan wajib diisi');
  if (reason.length > MAX_REASON) throw invalid('reason', `Alasan maksimal ${MAX_REASON} karakter`);
  return reason;
};

/** Jumlah tiap produk, per id produk */
export const parseItems = (items: CreateTransactionInput['items'], max_quantity = MAX_QUANTITY): Map<string, number> => {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Produk wajib diisi minimal 1');
  if (items.length > MAX_ITEMS) throw invalid('items', `Maksimal ${MAX_ITEMS} produk per transaksi`);

  const quantities = new Map<string, number>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.product_id, `items[${i}].product_id`, 'Produk').toLowerCase();
    if (quantities.has(id)) throw invalid(`items[${i}].product_id`, 'Produk yang sama tidak boleh dua kali');
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > max_quantity) {
      throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat lebih dari 0');
    }
    quantities.set(id, item.quantity);
  });
  return quantities;
};

export const parsePayment = (input: CreateTransactionInput): PaymentChoice => {
  const method = typeof input?.payment_method === 'string' ? input.payment_method.trim().toUpperCase() : '';
  switch (method) {
    case CASH_VALUE_PARAM:
      return { method, cash_received: parseCashReceived(input.cash_received) };
    case QRIS_VALUE_PARAM:
      return { method };
    case VA_VALUE_PARAM:
      if (!isVaBank(input.bank)) throw invalid('bank', `Bank harus salah satu dari: ${Object.keys(VA_BANKS).join(', ')}`);
      return { method, bank: input.bank };
    case EWALLET_VALUE_PARAM:
      if (!isEwallet(input.ewallet)) throw invalid('ewallet', `E-wallet harus salah satu dari: ${Object.keys(EWALLETS).join(', ')}`);
      return { method, ewallet: input.ewallet, phone: input.ewallet === 'ovo' ? parsePhone(input.phone, 'phone', 'Nomor HP yang terdaftar di OVO') : null };
    default:
      throw invalid('payment_method', 'Metode pembayaran harus TUNAI, QRIS, VA, atau E-WALLET');
  }
};
