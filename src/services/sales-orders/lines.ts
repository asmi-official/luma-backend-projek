import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { formatPacked, toUnitPrice } from '../../utils/pack';
import { roundMoney } from '../../utils/quantity';
import type Product from '../products/model';
import { findBulkProducts } from '../products/repository';
import type { SalesOrderItemAttributes } from '../sales-order-items/model';
import type { OrderedAmount } from './validation';

const RELOAD = 'Muat ulang toko lalu periksa keranjangnya.';

/** Baris SO yang belum punya nomor SO, dengan cabang yang menjualnya */
export type OrderLine = Omit<SalesOrderItemAttributes, 'id' | 'sales_order_id' | 'owner_id'> & { company_id: string; subtotal: number };

const assertStillSold = (product: Product, { packs, pack_size, loose }: OrderedAmount): void => {
  const { name, unit, pack_unit, pack_price, bulk_price } = product;
  if (packs > 0 && !Number(pack_price)) throw new ConflictError(`${name} sekarang hanya dijual per ${unit}. ${RELOAD}`);
  if (packs > 0 && pack_size !== product.pack_size) throw new ConflictError(`Isi ${pack_unit} ${name} baru saja berubah menjadi ${product.pack_size} ${unit}. ${RELOAD}`);
  if (loose > 0 && !Number(bulk_price)) throw new ConflictError(`${name} hanya dijual per ${pack_unit}. ${RELOAD}`);
};

/** Yang dibeli per satuan besar dan yang lepas menjadi dua baris, karena harganya berbeda. Harganya tetap dicatat per satuan kecil */
const toLines = (product: Product, { packs, loose }: OrderedAmount): OrderLine[] => {
  const { id, company_id, name, unit, pack_unit, pack_size, pack_price, bulk_price, lead_time_days } = product;
  const base = { product_id: id, company_id: company_id!, product_name: name, unit, lead_time_days };
  return [
    ...(packs > 0
      ? [{ ...base, pack_unit, pack_size, quantity: packs * pack_size!, price: toUnitPrice(Number(pack_price), pack_size!), subtotal: roundMoney(packs * Number(pack_price)) }]
      : []),
    ...(loose > 0 ? [{ ...base, pack_unit: null, pack_size: null, quantity: loose, price: bulk_price!, subtotal: roundMoney(loose * Number(bulk_price)) }] : []),
  ];
};

/** Harga, minimal order, dan satuan dibaca dari server; dari pemesan hanya produk dan jumlahnya */
export const readOrderLines = async (amounts: Map<string, OrderedAmount>, company_ids: string[], t: Transaction): Promise<OrderLine[]> => {
  const ids = [...amounts.keys()];
  const products = await findBulkProducts(company_ids, ids, t);
  if (products.length !== ids.length) throw new ConflictError(`Ada produk yang sudah tidak dijual. ${RELOAD}`);
  for (const product of products) assertStillSold(product, amounts.get(product.id)!);

  const short = products.filter(({ id, min_order }) => {
    const { packs, pack_size, loose } = amounts.get(id)!;
    return packs * pack_size + loose < (min_order ?? 1);
  });
  if (short.length > 0) {
    // yang hanya dijual per karton dibulatkan ke atas, karena kartonnya tidak bisa dipecah
    const minimum = ({ min_order, unit, bulk_price, pack_unit, pack_size }: Product): string =>
      bulk_price ? `${min_order} ${unit}` : formatPacked(Math.ceil(min_order! / pack_size!) * pack_size!, unit, { pack_unit, pack_size });
    throw new ConflictError(`Jumlahnya kurang dari minimal order: ${short.map((product) => `${product.name} minimal ${minimum(product)}`).join(', ')}`);
  }
  return products.flatMap((product) => toLines(product, amounts.get(product.id)!));
};

export const sumLines = (lines: OrderLine[]): number => roundMoney(lines.reduce((sum, { subtotal }) => sum + subtotal, 0));
