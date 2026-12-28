import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parseItems, parsePhone } from '../transactions/validation';
import { SALES_ORDER_STATUSES, type SalesOrderStatus } from './model';
import type { CreateSalesOrderInput } from './types';

// pesanan partai bisa jauh lebih banyak daripada satu transaksi Kasir
const MAX_QUANTITY = 10_000_000;

const parseText = (value: unknown, field: string, label: string, max: number): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw invalid(field, `${label} maksimal ${max} karakter`);
  return text || null;
};

const requireText = (value: unknown, field: string, label: string, max: number): string => {
  const text = parseText(value, field, label, max);
  if (!text) throw invalid(field, `${label} wajib diisi`);
  return text;
};

export const parseSalesOrder = (input: CreateSalesOrderInput = {}) => ({
  shop_id: assertUuid(input.shop_id, 'shop_id', 'Toko'),
  quantities: parseItems(input.items, MAX_QUANTITY),
  buyer: {
    buyer_name: requireText(input.buyer_name, 'buyer_name', 'Nama usaha', 150),
    contact_name: requireText(input.contact_name, 'contact_name', 'Nama penerima', 100),
    contact_phone: parsePhone(input.contact_phone, 'contact_phone', 'Nomor WhatsApp'),
    address: requireText(input.address, 'address', 'Alamat pengiriman', 500),
    customer_po_no: parseText(input.customer_po_no, 'customer_po_no', 'Nomor PO', 100),
    note: parseText(input.note, 'note', 'Catatan', 500),
  },
});

export const parseRejectReason = (value: unknown): string => requireText(value, 'reason', 'Alasan penolakan', 200);

export const parseStatus = (value: unknown): SalesOrderStatus | undefined => {
  if (value === undefined || value === '') return undefined;
  const status = SALES_ORDER_STATUSES.find((known) => known === value);
  if (!status) throw invalid('status', `Status harus salah satu dari: ${SALES_ORDER_STATUSES.join(', ')}`);
  return status;
};
