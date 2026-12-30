import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import { ConflictError } from '../../utils/app-error';
import SalesOrderItem from '../sales-order-items/model';
import { toBonusName } from '../trade-promos/discount';
import type BonusShare from './model';
import { findWaitingShares, lockShares, updateShare } from './repository';
import { parseShareIds } from './validation';

type Buyer = { owner_id: string; company_id: string; customer_phone: string };

/** Jatah customer yang dipilih saat membuat SO */
export const pickWaitingShares = async (value: unknown, buyer: Buyer, t: Transaction): Promise<BonusShare[]> => {
  const ids = parseShareIds(value);
  if (ids.length === 0) return [];
  await lockShares(ids, t);
  const shares = await findWaitingShares(buyer, t, { id: ids });
  if (shares.length !== ids.length) throw new ConflictError('Bonus untuk customer ini baru saja berubah. Muat ulang lalu periksa lagi');
  return shares;
};

/** Total SO sesudah potongan dari jatahnya */
export const takeDiscount = (total: number, shares: Pick<BonusShare, 'amount'>[]): { total: number; discount_amount: number } => {
  const discount_amount = shares.reduce((sum, { amount }) => sum + (amount ?? 0), 0);
  if (discount_amount > 0 && total - discount_amount < 1) throw new ConflictError('Potongannya lebih besar dari harga pesanannya. Simpan untuk SO berikutnya');
  return { total: total - discount_amount, discount_amount };
};

type SharedGoods = Pick<BonusShare, 'id' | 'quantity' | 'item'>;

/** Barangnya menjadi baris Rp 0 di SO, dan stoknya baru terpotong saat DO terbit. Potongannya diurus pemanggil, karena mengubah total SO */
export const attachShares = async (sales_order_id: string, shares: SharedGoods[], owner_id: string, t: Transaction): Promise<void> => {
  const goods = shares.flatMap(({ id, quantity, item }) => (item && quantity ? [{ share_id: id, quantity, item, item_id: randomUUID() }] : []));
  await SalesOrderItem.bulkCreate(
    goods.map(({ item_id, quantity, item: { name, unit } }) => ({
      id: item_id,
      sales_order_id,
      product_id: null,
      material_name: name,
      product_name: toBonusName(name),
      unit,
      quantity,
      price: 0,
      is_bonus: true,
      lead_time_days: null,
      owner_id,
    })),
    { transaction: t }
  );
  const rows = new Map(goods.map(({ share_id, item_id }) => [share_id, item_id]));
  for (const { id } of shares) await updateShare(id, { sales_order_id, sales_order_item_id: rows.get(id) ?? null }, t);
};
