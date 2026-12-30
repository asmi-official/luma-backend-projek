import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { toUnitPrice } from '../../utils/pack';
import { wibDate } from '../../utils/time';
import { parsePack, parsePrice } from '../purchase-orders/validation';
import { readJson } from '../return-orders/validation';
import { requireText } from '../sales-orders/validation';
import { parseDay } from '../trade-promos/validation';
import type { AgreedPriceInput, SupplierAgreementInput } from './types';

const MAX_ITEMS = 100;

const parseItem = (item: AgreedPriceInput | undefined, i: number) => {
  const path = `prices[${i}]`;
  const price = parsePrice(item?.price, `${path}.price`);
  const pack = parsePack(item, path);
  return {
    name: requireText(item?.name, `${path}.name`, 'Nama barang', 255),
    price: pack ? toUnitPrice(price, pack.pack_size) : price,
    pack_unit: pack?.pack_unit ?? null,
    pack_size: pack?.pack_size ?? null,
    unit_id: item?.unit_id ? assertUuid(item.unit_id, `${path}.unit_id`, 'Satuan') : null,
  };
};

export type ParsedPrice = ReturnType<typeof parseItem>;

const parsePrices = (value: unknown): ParsedPrice[] => {
  const items = readJson(value);
  if (!Array.isArray(items) || items.length === 0) throw invalid('prices', 'Barang wajib diisi minimal 1');
  if (items.length > MAX_ITEMS) throw invalid('prices', `Maksimal ${MAX_ITEMS} barang per kesepakatan`);
  const prices = items.map(parseItem);
  const names = prices.map(({ name }) => name.toLowerCase());
  names.forEach((name, i) => {
    if (names.indexOf(name) !== i) throw invalid(`prices[${i}].name`, 'Barang yang sama tidak boleh dua kali');
  });
  return prices;
};

const parsePeriod = (input: SupplierAgreementInput) => {
  const starts_on = parseDay(input.starts_on, 'starts_on', 'Tanggal mulai');
  const ends_on = parseDay(input.ends_on, 'ends_on', 'Tanggal selesai');
  if (ends_on < starts_on) throw invalid('ends_on', 'Tanggal selesai tidak boleh sebelum tanggal mulai');
  if (ends_on < wibDate(new Date())) throw invalid('ends_on', 'Tanggal selesai tidak boleh sudah lewat');
  return { starts_on, ends_on };
};

export const parseAgreement = (input: SupplierAgreementInput = {}) => {
  const base = { supplier_id: assertUuid(input.supplier_id, 'supplier_id', 'Supplier'), ...parsePeriod(input) };
  if (input.kind === 'price') return { kind: 'price' as const, name: 'Kesepakatan harga', max_amount: null, prices: parsePrices(input.prices), ...base };
  if (input.kind !== 'cost') throw invalid('kind', 'Pilih harga atau biaya');
  const isLimited = input.max_amount !== undefined && input.max_amount !== null && input.max_amount !== '';
  return {
    kind: 'cost' as const,
    name: requireText(input.name, 'name', 'Biaya', 100),
    max_amount: isLimited ? parsePrice(input.max_amount, 'max_amount', 'Batas biaya wajib diisi dalam rupiah') : null,
    prices: null,
    ...base,
  };
};

export type ParsedAgreement = ReturnType<typeof parseAgreement>;
