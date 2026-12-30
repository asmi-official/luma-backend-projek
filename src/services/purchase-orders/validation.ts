import { invalid } from '../../utils/app-error';
import { toUnitPrice } from '../../utils/pack';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { parseTerms } from '../payment-terms/terms';
import { readJson } from '../return-orders/validation';
import { parseText, requireText } from '../sales-orders/validation';
import { PURCHASE_ORDER_STATUSES, type PurchaseOrderStatus } from './model';
import type { CreatePurchaseOrderInput, PurchaseOrderItemInput, ReceiveGoodsInput } from './types';

const MAX_ITEMS = 100;
const MAX_QUANTITY = 1e9;
/** Batas kolom total, sama dengan purchases.total_amount */
const MAX_AMOUNT = 1e12;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Dua desimal, sama dengan jumlah di Pengeluaran, supaya hitungannya cocok dengan yang tertulis di PDF */
const parseAmount = (value: unknown, field: string): number => {
  const amount = value === '' || value === null ? NaN : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_QUANTITY) throw invalid(field, 'Jumlah harus lebih dari 0');
  if (Math.abs(round2(amount) - amount) > 1e-9) throw invalid(field, 'Jumlah maksimal 2 angka di belakang koma');
  return round2(amount);
};

export const parsePrice = (value: unknown, field: string, message = 'Harga wajib diisi dalam rupiah'): number => {
  const price = Number(value);
  if (!Number.isInteger(price) || price < 1 || price >= MAX_AMOUNT) throw invalid(field, message);
  return price;
};

export const lineTotal = ({ quantity, price }: { quantity: number; price: number }): number => Math.round(quantity * price);

export const sumLines = (lines: { quantity: number; price: number }[]): number => lines.reduce((total, line) => total + lineTotal(line), 0);

const parseDate = (value: unknown, field: string, label: string): string => {
  const date = typeof value === 'string' ? value.trim() : '';
  if (!date) throw invalid(field, `${label} wajib diisi`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) throw invalid(field, `${label} tidak valid`);
  return date;
};

/** Tanpa keduanya, barangnya dibeli per satuan stoknya */
export const parsePack = (item: Pick<PurchaseOrderItemInput, 'pack_unit' | 'pack_size'> | undefined, path: string) => {
  const pack_unit = parseText(item?.pack_unit, `${path}.pack_unit`, 'Satuan besar', 50);
  if (!pack_unit) return null;
  const pack_size = parseAmount(item?.pack_size ?? null, `${path}.pack_size`);
  if (pack_size <= 1) throw invalid(`${path}.pack_size`, `Isi 1 ${pack_unit} harus lebih dari 1`);
  return { pack_unit, pack_size };
};

/** Dicatat dalam satuan stoknya, supaya barang datang, return, dan harga modal tidak perlu tahu cara membelinya */
const toStockUnit = (bought: { quantity: number; price: number }, pack: ReturnType<typeof parsePack>, path: string) => {
  if (!pack) return { ...bought, pack_unit: null, pack_size: null };
  if (!Number.isInteger(bought.quantity)) throw invalid(`${path}.quantity`, `Jumlah ${pack.pack_unit} harus bilangan bulat`);
  const quantity = round2(bought.quantity * pack.pack_size);
  if (quantity > MAX_QUANTITY) throw invalid(`${path}.quantity`, 'Jumlahnya terlalu banyak');
  return { quantity, price: toUnitPrice(bought.price, pack.pack_size), ...pack };
};

const parseItemPrice = (item: PurchaseOrderItemInput | undefined, quantity: number, field: string): number => {
  const price = parsePrice(item?.price, field);
  if (lineTotal({ quantity, price }) < 1) throw invalid(field, 'Subtotal minimal Rp1');
  return price;
};

const parseItem = (item: PurchaseOrderItemInput | undefined, i: number) => {
  const quantity = parseAmount(item?.quantity, `items[${i}].quantity`);
  if (quantity === 0) throw invalid(`items[${i}].quantity`, 'Jumlah harus lebih dari 0');
  const is_bonus = item?.is_bonus === true;
  const price = is_bonus ? 0 : parseItemPrice(item, quantity, `items[${i}].price`);
  return {
    name: requireText(item?.name, `items[${i}].name`, 'Nama bahan', 255),
    ...toStockUnit({ quantity, price }, parsePack(item, `items[${i}]`), `items[${i}]`),
    unit_id: item?.unit_id ? assertUuid(item.unit_id, `items[${i}].unit_id`, 'Satuan') : null,
    products: item?.products,
    is_bonus,
  };
};

export type OrderLine = ReturnType<typeof parseItem>;

const parseDiscount = (value: unknown, subtotal: number): number => {
  if (value === undefined || value === null || value === '') return 0;
  const discount = Number(value);
  if (!Number.isInteger(discount) || discount < 0) throw invalid('discount_amount', 'Potongan harus dalam rupiah');
  if (discount >= subtotal) throw invalid('discount_amount', 'Potongan harus lebih kecil dari harga barangnya');
  return discount;
};

const parseLines = (items: PurchaseOrderItemInput[] | undefined): OrderLine[] => {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Barang wajib diisi minimal 1');
  if (items.length > MAX_ITEMS) throw invalid('items', `Maksimal ${MAX_ITEMS} barang per PO`);
  const lines = items.map(parseItem);
  if (lines.every(({ is_bonus }) => is_bonus)) throw invalid('items', 'Barang yang dibeli wajib diisi minimal 1');
  lines.forEach(({ name, is_bonus }, i) => {
    const first = lines.findIndex((line) => line.is_bonus === is_bonus && line.name.toLowerCase() === name.toLowerCase());
    if (first !== i) throw invalid(`items[${i}].name`, 'Barang yang sama tidak boleh dua kali');
  });
  return lines;
};

export const parsePurchaseOrder = (input: CreatePurchaseOrderInput = {}) => {
  const lines = parseLines(input.items);
  const subtotal = sumLines(lines);
  if (subtotal >= MAX_AMOUNT) throw invalid('items', 'Total PO terlalu besar');
  const discount_amount = parseDiscount(input.discount_amount, subtotal);
  const total = subtotal - discount_amount;

  const needed_date = parseDate(input.needed_date, 'needed_date', 'Tanggal dibutuhkan');
  if (needed_date < wibDate(new Date())) throw invalid('needed_date', 'Tanggal dibutuhkan tidak boleh sudah lewat');
  return {
    company_id: assertUuid(input.company_id, 'company_id', 'Cabang'),
    supplier_id: assertUuid(input.supplier_id, 'supplier_id', 'Supplier'),
    needed_date,
    note: parseText(input.note, 'note', 'Catatan', 500),
    lines,
    discount_amount,
    total,
    ...parseTerms(input, total),
  };
};

/** Jumlah per barang PO, dipakai saat barang datang dan saat dikembalikan. 0 = barang itu tidak ikut */
export const parseItemAmounts = (value: unknown, verb: 'datang' | 'dikembalikan'): Map<string, number> => {
  const items = readJson(value);
  if (!Array.isArray(items)) throw invalid('items', `Jumlah yang ${verb} wajib diisi`);
  const amounts = new Map<string, number>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.item_id, `items[${i}].item_id`, 'Barang').toLowerCase();
    if (amounts.has(id)) throw invalid(`items[${i}].item_id`, 'Barang yang sama tidak boleh dua kali');
    const quantity = parseAmount(item.quantity, `items[${i}].quantity`);
    if (quantity > 0) amounts.set(id, quantity);
  });
  if (amounts.size === 0) throw invalid('items', `Isi jumlah yang ${verb} minimal untuk 1 barang`);
  return amounts;
};

/** Satu barang yang datang. `extra` = nasib kelebihannya */
export type ArrivedItem = { arrived: number; rejected: number; reject_reason: string | null; extra: 'return' | 'bonus' | undefined };

const parseArrivedItem = (item: Record<string, unknown>, arrived: number, path: string): ArrivedItem => {
  const rejected = parseAmount(item['rejected'] ?? 0, `${path}.rejected`);
  if (rejected > arrived) throw invalid(`${path}.rejected`, 'Yang ditolak tidak boleh lebih dari yang datang');
  return {
    arrived,
    rejected,
    reject_reason: rejected > 0 ? requireText(item['reject_reason'], `${path}.reject_reason`, 'Alasan ditolak', 200) : null,
    extra: oneOf(item['extra'], `${path}.extra`, ['return', 'bonus']),
  };
};

/** Kedatangan barang PO, lengkap dengan yang ditolak dan kelebihannya */
export const parseArrival = (input: ReceiveGoodsInput = {}) => {
  const { amounts, received_by } = parseReceipt(input);
  const rows = readJson(input.items) as Record<string, unknown>[];
  const items = new Map<string, ArrivedItem>();
  rows.forEach((row, i) => {
    const id = String(row['item_id']).toLowerCase();
    if (amounts.has(id)) items.set(id, parseArrivedItem(row, amounts.get(id)!, `items[${i}]`));
  });
  return { items, received_by };
};

export const parseReceipt = (input: ReceiveGoodsInput = {}) => ({
  amounts: parseItemAmounts(input.items, 'datang'),
  received_by: requireText(input.received_by, 'received_by', 'Nama penerima', 100),
});

export const parsePaidDate = (value: unknown): string => {
  const date = parseDate(value, 'paid_date', 'Tanggal bayar');
  if (date > wibDate(new Date())) throw invalid('paid_date', 'Tanggal bayar tidak boleh lebih dari hari ini');
  return date;
};

const oneOf = <T extends string>(value: unknown, field: string, known: readonly T[]): T | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const found = known.find((option) => option === value);
  if (!found) throw invalid(field, `Pilihan harus salah satu dari: ${known.join(', ')}`);
  return found;
};

export type PurchaseOrderStage = 'running' | 'history';

export const parseListFilter = ({ stage, status }: { stage?: string; status?: string }): { stage?: PurchaseOrderStage; status?: PurchaseOrderStatus } => ({
  stage: oneOf(stage, 'stage', ['running', 'history']),
  status: oneOf(status, 'status', PURCHASE_ORDER_STATUSES),
});
