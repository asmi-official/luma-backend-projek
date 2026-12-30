import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import { formatQuantity, roundQuantity } from '../../utils/quantity';
import { findProductsByIds } from '../products/repository';
import { syncProductCosts } from '../products/costing';
import { adjustBatches, bulkCreateBatches, findBatchProductIds, lockBatches } from './repository';
import type { BatchItemInput } from './types';

type StockRow = { name: string; unit_id: string; quantity: number; unit_cost: number; pack_unit: string | null; pack_size: number | null; products: BatchItemInput[] };
type StockContext = { company_id: string; owner_id: string; user_id: string; email: string; notes: string };

/**
 * Barang dari PO masuk stok, satu stok masuk per baris dan urutan id-nya sama dengan urutan barisnya. Produk yang sudah
 * dihapus dilewati: barangnya tetap datang walau tidak ada lagi yang memakainya.
 */
export const receiveStock = async (rows: StockRow[], { company_id, owner_id, user_id, email, notes }: StockContext, t: Transaction): Promise<string[]> => {
  const author = { owner_id, created_by: email, updated_by: email };
  const productIds = [...new Set(rows.flatMap(({ products }) => products.map(({ product_id }) => product_id)))];
  const live = new Set((await findProductsByIds(productIds, owner_id, t)).map(({ id }) => id));

  const batches = rows.map((row) => ({ id: randomUUID(), ...row }));
  await bulkCreateBatches(
    batches.map(({ id, name, unit_id, quantity, unit_cost, pack_unit, pack_size }) => ({ id, name, unit_id, pack_unit, pack_size, stock: quantity, remaining_stock: quantity, unit_cost, notes, company_id, user_id, ...author })),
    batches.flatMap(({ id, products }) =>
      products
        .filter(({ product_id }) => live.has(product_id))
        .map(({ product_id, quantity, unit_id }) => ({ inventory_id: id, product_id, quantity: Number(quantity), unit_id, ...author }))
    ),
    t
  );
  await syncProductCosts([...live], t);
  return batches.map(({ id }) => id);
};

/** Barang yang keluar lagi karena dikembalikan ke supplier, diambil dari stok masuk miliknya sendiri */
export const takeStock = async (rows: { name: string; unit: string; quantity: number; inventory_ids: string[] }[], email: string, t: Transaction): Promise<void> => {
  const batches = await lockBatches(rows.flatMap(({ inventory_ids }) => inventory_ids), t);
  const changes = new Map<string, number>();
  for (const { name, unit, quantity, inventory_ids } of rows) {
    let rest = quantity;
    for (const { id, remaining_stock } of batches.filter((batch) => inventory_ids.includes(batch.id))) {
      const taken = Math.min(rest, remaining_stock);
      if (taken > 0) changes.set(id, -taken);
      rest = roundQuantity(rest - taken);
    }
    if (rest > 0) throw new ConflictError(`Stok ${name} dari PO ini di Inventory tinggal ${formatQuantity(roundQuantity(quantity - rest))} ${unit}`);
  }
  await adjustBatches(changes, email, t);
  await syncProductCosts(await findBatchProductIds([...changes.keys()], t), t);
};

/** Barang yang batal dikembalikan masuk ke stok masuknya yang terbaru, atau jadi stok masuk baru kalau yang lama sudah dihapus */
export const restoreStock = async (rows: (StockRow & { inventory_ids: string[] })[], context: StockContext, t: Transaction): Promise<void> => {
  const batches = await lockBatches(rows.flatMap(({ inventory_ids }) => inventory_ids), t);
  const targets = rows.map((row) => ({ row, batch: batches.find(({ id }) => row.inventory_ids.includes(id)) }));
  const changes = new Map(targets.flatMap(({ row, batch }) => (batch ? [[batch.id, row.quantity] as const] : [])));
  if (changes.size > 0) {
    await adjustBatches(changes, context.email, t);
    await syncProductCosts(await findBatchProductIds([...changes.keys()], t), t);
  }
  const orphans = targets.filter(({ batch }) => !batch).map(({ row }) => row);
  if (orphans.length > 0) await receiveStock(orphans, context, t);
};
