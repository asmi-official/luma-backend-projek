import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { requireText } from '../sales-orders/validation';
import { parsePhone } from '../transactions/validation';
import type { ShareBonusInput } from './types';

const MAX_SHARES = 100;

const parseItems = (items: ShareBonusInput['items']): Map<string, number> => {
  if (items !== undefined && !Array.isArray(items)) throw invalid('items', 'Isi jumlah yang dibagikan');
  const quantities = new Map<string, number>();
  (items ?? []).forEach((item, i) => {
    const id = assertUuid(item?.item_id, `items[${i}].item_id`, 'Barang').toLowerCase();
    const quantity = Number(item.quantity ?? 0);
    if (!Number.isInteger(quantity) || quantity < 0) throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat');
    if (quantities.has(id)) throw invalid(`items[${i}].item_id`, 'Barang yang sama tidak boleh dua kali');
    if (quantity > 0) quantities.set(id, quantity);
  });
  return quantities;
};

const parseAmount = (value: unknown): number => {
  const amount = Number(value ?? 0);
  if (!Number.isInteger(amount) || amount < 0) throw invalid('amount', 'Potongan harus dalam rupiah');
  return amount;
};

/** Untuk satu SO, atau untuk customer yang belum punya SO */
export const parseShare = (input: ShareBonusInput = {}) => {
  const quantities = parseItems(input.items);
  const amount = parseAmount(input.amount);
  if (quantities.size === 0 && amount === 0) throw invalid('items', 'Isi jumlah barang atau potongan yang dibagikan');
  const target = input.sales_order_id
    ? { sales_order_id: assertUuid(input.sales_order_id, 'sales_order_id', 'Sales Order') }
    : { customer_name: requireText(input.customer_name, 'customer_name', 'Nama customer', 150), customer_phone: parsePhone(input.customer_phone, 'customer_phone', 'Nomor WhatsApp') };
  return { quantities, amount, target };
};

export const parseShareIds = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_SHARES) throw invalid('bonus_share_ids', 'Pilihan bonusnya tidak valid');
  return [...new Set(value.map((id) => assertUuid(id, 'bonus_share_ids', 'Bonus').toLowerCase()))];
};
