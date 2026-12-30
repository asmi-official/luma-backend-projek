import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { requireText } from '../sales-orders/validation';
import { parsePhone } from '../transactions/validation';
import type { PromoCustomer, PromoForm, PromoFunder } from './model';
import type { TradePromoInput } from './types';

const MAX_PRODUCTS = 50;
const MAX_CUSTOMERS = 100;
const MAX_QUANTITY = 1_000_000;
const MAX_MONEY = 1e12;
/** SO yang total bayarnya nol tidak bisa ditagih, jadi gratis semua memakai bentuk barang gratis */
const MAX_PERCENT = 90;

const parseOption = <T extends string>(value: unknown, field: string, known: readonly T[], message: string): T => {
  const found = known.find((option) => option === value);
  if (!found) throw invalid(field, message);
  return found;
};

const parseWhole = (value: unknown, field: string, label: string, max: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) throw invalid(field, `${label} harus bilangan bulat lebih dari 0`);
  return value;
};

/** Tanggal YYYY-MM-DD yang benar-benar ada */
export const parseDay = (value: unknown, field: string, label: string): string => {
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(field, `${label} wajib diisi`);
  return value as string;
};

const parseValue = (value: unknown, form: PromoForm, funded_by: PromoFunder): number => {
  if (form === 'percent') {
    if (typeof value !== 'number' || !(value > 0) || value > MAX_PERCENT || Math.round(value * 100) !== value * 100) throw invalid('value', `Potongan harus 0,01 sampai ${MAX_PERCENT} persen`);
    return value;
  }
  // barang gratis yang ditanggung sendiri tidak pernah ditagih ke siapa pun
  if (form === 'goods' && funded_by === 'self') return 0;
  return parseWhole(value, 'value', form === 'amount' ? 'Potongan per satuan' : 'Nilai pengganti per barang', MAX_MONEY);
};

const parseIds = (value: unknown, form: PromoForm): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid('product_ids', 'Pilih barang yang ikut promo');
  if (form === 'goods' && value.length > 1) throw invalid('product_ids', 'Promo barang gratis hanya untuk 1 barang yang dibeli');
  if (value.length > MAX_PRODUCTS) throw invalid('product_ids', `Maksimal ${MAX_PRODUCTS} barang per promo`);
  return [...new Set(value.map((id, i) => assertUuid(id, `product_ids[${i}]`, 'Barang').toLowerCase()))];
};

const parseCustomers = (value: unknown): PromoCustomer[] | null => {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0) throw invalid('customers', 'Pilih customer-nya, atau pilih Semua customer');
  if (value.length > MAX_CUSTOMERS) throw invalid('customers', `Maksimal ${MAX_CUSTOMERS} customer per promo`);
  const customers = value.map((row, i) => ({
    name: requireText(row?.name, `customers[${i}].name`, 'Nama customer', 150),
    phone: parsePhone(row?.phone, `customers[${i}].phone`, 'Nomor WhatsApp'),
  }));
  return [...new Map(customers.map((row) => [row.phone, row])).values()];
};

const parsePeriod = (input: TradePromoInput, funded_by: PromoFunder) => {
  const starts_on = parseDay(input.starts_on, 'starts_on', 'Tanggal mulai');
  const ends_on = parseDay(input.ends_on, 'ends_on', 'Tanggal selesai');
  if (ends_on < starts_on) throw invalid('ends_on', 'Tanggal selesai tidak boleh sebelum tanggal mulai');
  if (ends_on < wibDate(new Date())) throw invalid('ends_on', 'Tanggal selesai tidak boleh sudah lewat');
  if (funded_by === 'self') return { starts_on, ends_on, claim_until: null };
  const claim_until = parseDay(input.claim_until, 'claim_until', 'Batas klaim');
  if (claim_until < ends_on) throw invalid('claim_until', 'Batas klaim tidak boleh sebelum promo selesai');
  return { starts_on, ends_on, claim_until };
};

const parseBonus = (input: TradePromoInput, form: PromoForm) =>
  form === 'goods'
    ? {
        buy_quantity: parseWhole(input.buy_quantity, 'buy_quantity', 'Jumlah yang dibeli', MAX_QUANTITY),
        free_quantity: parseWhole(input.free_quantity, 'free_quantity', 'Jumlah yang gratis', MAX_QUANTITY),
        free_product_id: assertUuid(input.free_product_id, 'free_product_id', 'Barang gratis').toLowerCase(),
      }
    : { buy_quantity: null, free_quantity: null, free_product_id: null };

const parseLimits = (input: TradePromoInput, form: PromoForm, free_quantity: number | null) => {
  const read = (value: unknown, field: string, label: string) =>
    value === undefined || value === null ? null : parseWhole(value, field, label, form === 'goods' ? MAX_QUANTITY : MAX_MONEY);
  const budget = read(input.budget, 'budget', 'Limit promo');
  const max_per_customer = read(input.max_per_customer, 'max_per_customer', 'Maksimal per customer');
  if (max_per_customer !== null && budget !== null && max_per_customer > budget) throw invalid('max_per_customer', 'Tidak boleh lebih besar dari limit promonya');
  if (max_per_customer !== null && free_quantity !== null && max_per_customer < free_quantity) throw invalid('max_per_customer', `Minimal ${free_quantity}, sebanyak gratisnya`);
  return { budget, max_per_customer };
};

export const parseTradePromo = (input: TradePromoInput = {}) => {
  const funded_by = parseOption(input.funded_by, 'funded_by', ['supplier', 'self'] as const, 'Pilih siapa yang menanggung promonya');
  const form = parseOption(input.form, 'form', ['percent', 'amount', 'goods'] as const, 'Pilih potongan uang atau barang gratis');
  const bonus = parseBonus(input, form);
  return {
    name: requireText(input.name, 'name', 'Nama promo', 100),
    funded_by,
    supplier_id: funded_by === 'supplier' ? assertUuid(input.supplier_id, 'supplier_id', 'Supplier') : null,
    form,
    value: parseValue(input.value, form, funded_by),
    product_ids: parseIds(input.product_ids, form),
    // untuk barang gratis syaratnya sudah di "setiap beli"
    min_quantity: form === 'goods' ? bonus.buy_quantity! : parseWhole(input.min_quantity ?? 1, 'min_quantity', 'Minimal pembelian', MAX_QUANTITY),
    ...bonus,
    ...parseLimits(input, form, bonus.free_quantity),
    ...parsePeriod(input, funded_by),
    customers: parseCustomers(input.customers),
  };
};

export type ParsedPromo = ReturnType<typeof parseTradePromo>;

/** Tahap di layar daftarnya */
export type PromoStage = 'running' | 'waiting' | 'history';

export const parsePromoStage = (value: unknown): PromoStage | undefined => {
  if (value === undefined || value === '') return undefined;
  return parseOption(value, 'stage', ['running', 'waiting', 'history'] as const, 'Tahap promo harus running, waiting, atau history');
};
