import { rupiah } from '../../utils/pdf';
import type SalesOrderItem from '../sales-order-items/model';
import { discountOf } from '../trade-promos/discount';

type Item = Pick<SalesOrderItem, 'product_name' | 'unit' | 'pack_unit' | 'pack_size' | 'quantity' | 'price' | 'normal_price'>;

/** Barang dengan harga normalnya, karena potongan promo ditulis satu baris di bawahnya */
export const toPricedItems = (items: Item[]) =>
  items.map(({ product_name, quantity, unit, pack_unit, pack_size, price, normal_price }) => ({ name: product_name, quantity, unit, pack_unit, pack_size, price: Number(normal_price ?? price) }));

type Discounted = { items: Item[]; total: string | number; discount_amount: string | number; balance_amount?: string | number };

/** Promo dan potongan dulu, lalu saldo credit note customer yang memotong sisanya */
const listDiscounts = ({ items, discount_amount, balance_amount = 0 }: Omit<Discounted, 'total'>): { label: string; amount: number }[] =>
  [
    { label: 'Potongan promo', amount: discountOf(items) },
    { label: 'Potongan', amount: Number(discount_amount) },
    { label: 'Saldo credit note', amount: Number(balance_amount) },
  ].filter(({ amount }) => amount > 0);

/** Potongan di invoice. Siapa yang menanggungnya tidak pernah ditulis untuk customer */
export const toDeductions = ({ items, total, discount_amount, balance_amount }: Discounted): { label: string; amount: number }[] => {
  const cuts = listDiscounts({ items, discount_amount, balance_amount });
  const subtotal = Number(total) + cuts.reduce((sum, { amount }) => sum + amount, 0);
  return cuts.length > 0 ? [{ label: 'Harga barang', amount: subtotal }, ...cuts.map(({ label, amount }) => ({ label, amount: -amount }))] : [];
};

export const discountFacts = (order: Omit<Discounted, 'total'>): { label: string; value: string }[] => listDiscounts(order).map(({ label, amount }) => ({ label, value: rupiah(amount) }));
