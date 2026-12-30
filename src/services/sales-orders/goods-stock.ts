import type { Transaction } from 'sequelize';
import { countMakeable } from '../inventory/materials';
import { findWholeBatches, type WholeMaterial } from '../inventory/repository';
import { readAvailableStocks, type AvailableStock } from '../products/makeable';
import type { SalesOrderItemAttributes } from '../sales-order-items/model';

type Goods = Pick<SalesOrderItemAttributes, 'id' | 'product_id' | 'material_name' | 'unit'>;

/** Barang gratis dari Inventory; `key` = id baris SO-nya */
export const toWholeMaterials = (company_id: string, items: Goods[]): WholeMaterial[] =>
  items.flatMap(({ id, material_name, unit }) => (material_name ? [{ key: id, company_id, name: material_name, unit }] : []));

/** Yang bisa dikirim sekarang per baris SO: stok produk, sisa bahan di Inventory, atau kosong kalau stoknya tidak dicatat */
export const readGoodsStocks = async (orders: { company_id: string; items: Goods[] }[], t: Transaction): Promise<(item: Goods) => AvailableStock> => {
  const ids = orders.flatMap(({ items }) => items.flatMap(({ product_id }) => product_id ?? []));
  const stockOf = await readAvailableStocks([...new Set(ids)], t);
  const batches = await findWholeBatches(orders.flatMap(({ company_id, items }) => toWholeMaterials(company_id, items)), t);
  return ({ id, product_id }) => {
    if (product_id) return stockOf(product_id);
    const own = batches.filter((batch) => batch.product_id === id);
    return { stock: own.length > 0 ? countMakeable(own) : null, made_to_order: false };
  };
};
