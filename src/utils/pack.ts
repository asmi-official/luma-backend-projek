import { formatQuantity, roundMoney } from './quantity';

/** Satuan besar satu barang, misalnya karton isi 24. Keduanya kosong kalau hanya memakai satuan kecil */
export type Pack = { pack_unit?: string | null; pack_size?: number | string | null };

const PRICE_DECIMALS = 1e8;

/**
 * Harga per satuan kecil dari harga satuan besarnya. 8 desimal, supaya dikali jumlahnya kembali pas walau tidak habis
 * dibagi (Rp100.000 isi 24).
 */
export const toUnitPrice = (pack_price: number, pack_size: number): number => Math.round((pack_price / pack_size) * PRICE_DECIMALS) / PRICE_DECIMALS;

export const toPackPrice = (unit_price: number, pack_size: number): number => roundMoney(unit_price * pack_size);

/** Harga dari kolom NUMERIC: "24000.00", dan desimal yang lebih panjang hanya kalau memang tidak bulat */
export const readPrice = (value: string | number): string => {
  const price = Number(value);
  return roundMoney(price) === price ? price.toFixed(2) : String(price);
};

const splitPacks = (quantity: number, size: number) => {
  const packs = Math.floor(quantity / size + 1e-9);
  return { packs, loose: roundMoney(quantity - packs * size) };
};

/** "10 karton + 6 botol"; tanpa satuan besar cukup "246 botol" */
export const formatPacked = (quantity: number, unit: string, { pack_unit, pack_size }: Pack): string => {
  if (!pack_unit || !pack_size) return `${formatQuantity(quantity)} ${unit}`;
  const { packs, loose } = splitPacks(quantity, Number(pack_size));
  const parts = [...(packs > 0 ? [`${formatQuantity(packs)} ${pack_unit}`] : []), ...(loose > 0 || packs === 0 ? [`${formatQuantity(loose)} ${unit}`] : [])];
  return parts.join(' + ');
};

type Priced = { quantity: number; unit: string; price: number } & Pack;

/** Baris dengan satuan yang dibeli: 10 karton x Rp576.000. Yang kartonnya tidak utuh tetap per satuan kecil */
export const toBoughtUnit = ({ quantity, unit, price, pack_unit, pack_size }: Priced): { quantity: number; unit: string; price: number } => {
  const size = Number(pack_size ?? 0);
  if (!pack_unit || !size) return { quantity, unit, price };
  const { packs, loose } = splitPacks(quantity, size);
  return packs > 0 && loose === 0 ? { quantity: packs, unit: pack_unit, price: toPackPrice(price, size) } : { quantity, unit, price };
};

/** Harga yang ditulis di dokumen: per satuan besar selama ada satu yang utuh */
export const shownPrice = ({ quantity, price, pack_size }: Omit<Priced, 'unit'>): number => {
  const size = Number(pack_size ?? 0);
  if (size === 0) return price;
  return quantity >= size ? toPackPrice(price, size) : Math.round(price);
};

/** Subtotal satu baris dokumen. Harga yang dibagi isi karton bisa menyisakan sen, jadi dibulatkan ke rupiah */
export const shownSubtotal = ({ quantity, price, pack_size }: Omit<Priced, 'unit'>): number => (pack_size ? Math.round(quantity * price) : quantity * price);
