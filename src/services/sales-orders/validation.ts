import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parseTerms, type PaymentTermsInput } from '../payment-terms/terms';
import { parsePhone } from '../transactions/validation';
import { SALES_ORDER_STATUSES } from './model';
import type { CreateAdminSalesOrderInput, CreateSalesOrderInput, OrderItemInput, SalesOrderStage } from './types';

// pesanan partai bisa jauh lebih banyak daripada satu transaksi Kasir
const MAX_QUANTITY = 10_000_000;
const MAX_ITEMS = 200;

export const parseText = (value: unknown, field: string, label: string, max: number): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw invalid(field, `${label} maksimal ${max} karakter`);
  return text || null;
};

export const requireText = (value: unknown, field: string, label: string, max: number): string => {
  const text = parseText(value, field, label, max);
  if (!text) throw invalid(field, `${label} wajib diisi`);
  return text;
};

export type OrderedAmount = { packs: number; pack_size: number; loose: number };

const parseCount = (value: unknown, field: string): number => {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_QUANTITY) throw invalid(field, 'Jumlah harus bilangan bulat');
  return value;
};

/** Jumlah tiap produk, per id produk: satuan besar dan satuan lepasnya */
export const parseOrderItems = (items: OrderItemInput[] | undefined): Map<string, OrderedAmount> => {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Produk wajib diisi minimal 1');
  if (items.length > MAX_ITEMS) throw invalid('items', `Maksimal ${MAX_ITEMS} produk per pesanan`);
  const amounts = new Map<string, OrderedAmount>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.product_id, `items[${i}].product_id`, 'Produk').toLowerCase();
    if (amounts.has(id)) throw invalid(`items[${i}].product_id`, 'Produk yang sama tidak boleh dua kali');
    const loose = parseCount(item.quantity, `items[${i}].quantity`);
    const packs = parseCount(item.packs, `items[${i}].packs`);
    const pack_size = parseCount(item.pack_size, `items[${i}].pack_size`);
    if (loose + packs === 0) throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat lebih dari 0');
    if (packs > 0 && pack_size === 0) throw invalid(`items[${i}].pack_size`, 'Isi satuan besarnya wajib dikirim');
    if (packs * pack_size + loose > MAX_QUANTITY) throw invalid(`items[${i}].quantity`, 'Jumlahnya terlalu banyak');
    amounts.set(id, { packs, pack_size, loose });
  });
  return amounts;
};

export const parseSalesOrder = (input: CreateSalesOrderInput = {}) => ({
  shop_id: assertUuid(input.shop_id, 'shop_id', 'Toko'),
  amounts: parseOrderItems(input.items),
  buyer: {
    buyer_name: requireText(input.buyer_name, 'buyer_name', 'Nama usaha', 150),
    contact_name: requireText(input.contact_name, 'contact_name', 'Nama penerima', 100),
    contact_phone: parsePhone(input.contact_phone, 'contact_phone', 'Nomor WhatsApp'),
    address: requireText(input.address, 'address', 'Alamat pengiriman', 500),
    customer_po_no: parseText(input.customer_po_no, 'customer_po_no', 'Nomor PO', 100),
    note: parseText(input.note, 'note', 'Catatan', 500),
  },
});

/** Nama customer sekaligus penerimanya, karena admin cukup mengisi satu nama */
export const parseAdminSalesOrder = (input: CreateAdminSalesOrderInput = {}) => {
  const name = requireText(input.customer_name, 'customer_name', 'Nama customer', 100);
  return {
    amounts: parseOrderItems(input.items),
    buyer: {
      buyer_name: name,
      contact_name: name,
      contact_phone: parsePhone(input.customer_phone, 'customer_phone', 'Nomor WhatsApp'),
      address: parseText(input.address, 'address', 'Alamat kirim', 500),
      customer_po_no: parseText(input.customer_po_no, 'customer_po_no', 'Nomor PO', 100),
      note: parseText(input.note, 'note', 'Catatan', 500),
    },
  };
};

export const parseReason = (value: unknown): string => requireText(value, 'reason', 'Alasan', 200);

/** Lunas, DP, atau Tempo, dan nasib DP-nya kalau customer batal */
export const parseOrderTerms = (input: (PaymentTermsInput & { deposit_refundable?: unknown }) | undefined, total: number) => {
  const terms = parseTerms(input, total);
  if (terms.payment_term !== 'deposit') return { ...terms, deposit_refundable: true };
  if (typeof input?.deposit_refundable !== 'boolean') throw invalid('deposit_refundable', 'Pilih DP kembali atau hangus kalau customer batal');
  return { ...terms, deposit_refundable: input.deposit_refundable };
};

const MAX_TRANSFER = 1e12;

/** Uang yang benar-benar masuk ke rekening. Tidak diisi berarti sebesar tagihannya */
export const parseTransferAmount = (value: unknown, remaining: number): number => {
  if (value === undefined) return remaining;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TRANSFER) throw invalid('amount', 'Uang yang masuk wajib diisi dalam rupiah');
  return value;
};

const STAGES: SalesOrderStage[] = [...SALES_ORDER_STATUSES, 'checking', 'history'];

export const parseStage = (value: unknown): SalesOrderStage | undefined => {
  if (value === undefined || value === '') return undefined;
  const stage = STAGES.find((known) => known === value);
  if (!stage) throw invalid('status', `Status harus salah satu dari: ${STAGES.join(', ')}`);
  return stage;
};
