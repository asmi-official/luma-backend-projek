import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { roundQuantity } from '../../utils/quantity';
import type InventoryItem from '../inventory-items/model';
import { findBatch, findProductBatches, findWholeBatches } from '../inventory/repository';
import { receiveStock } from '../inventory/stock';
import { adjustProductStocks, findProductsByIds } from '../products/repository';
import type DebitNote from './model';

/** none = stoknya tidak dicatat, jadi penggantiannya cukup dicatat di debit note */
type Target = { kind: 'none' } | { kind: 'product' } | { kind: 'material'; batch_id: string; per_product: number };

type RestockedNote = Pick<DebitNote, 'promo' | 'owner_id' | 'company_id'>;

/**
 * Ke mana barang penggantinya masuk. Produk yang dibuat saat dipesan tidak punya stok sendiri, jadi yang bertambah bahannya,
 * dan itu hanya jelas kalau bahannya satu macam: parfum jadi tidak bisa kembali menjadi bibit dan botol.
 */
const findTarget = async ({ promo, owner_id, company_id }: RestockedNote, t: Transaction): Promise<Target | null> => {
  if (promo?.form !== 'goods') return null;
  const goods = promo.free_product!;
  if (goods.id === null) {
    const batches = goods.source === 'material' ? await findWholeBatches([{ key: '', company_id, name: goods.name, unit: goods.unit }], t) : [];
    const latest = batches[batches.length - 1];
    return latest ? { kind: 'material', batch_id: latest.id, per_product: latest.per_product } : { kind: 'none' };
  }
  const [product] = await findProductsByIds([goods.id], owner_id, t);
  if (!product) return null;
  if (!product.made_to_order) return { kind: 'product' };
  const batches = await findProductBatches([product.id], t);
  const latest = batches[batches.length - 1];
  if (!latest || new Set(batches.map(({ name }) => name.toLowerCase())).size > 1) return null;
  return { kind: 'material', batch_id: latest.id, per_product: latest.per_product };
};

export const canRestock = async (note: RestockedNote, t: Transaction): Promise<boolean> => (await findTarget(note, t)) !== null;

/** Barang pengganti masuk stok. Modalnya nol, karena barang aslinya sudah tercatat keluar saat dikirim ke customer */
export const restock = async (note: DebitNote, quantity: number, requester: JwtPayload, t: Transaction): Promise<void> => {
  const target = await findTarget(note, t);
  if (!target) throw new ConflictError('Barang ini tidak punya stok yang bisa ditambah. Minta supplier mengganti dengan uang');
  if (target.kind === 'none') return;
  if (target.kind === 'product') return adjustProductStocks(new Map([[note.promo!.free_product!.id!, quantity]]), requester.email, t);
  const batch = (await findBatch({ id: target.batch_id }, t))!;
  const { name, unit_id } = batch;
  const items = batch.get('items') as InventoryItem[];
  await receiveStock(
    [{ name, unit_id, quantity: roundQuantity(quantity * target.per_product), unit_cost: 0, pack_unit: null, pack_size: null, products: items.map(({ product_id, quantity: each, unit_id: item_unit }) => ({ product_id, quantity: each, unit_id: item_unit })) }],
    { company_id: note.company_id, owner_id: note.owner_id, user_id: requester.user_id, email: requester.email, notes: `Barang pengganti ${note.note_no}` },
    t
  );
};
