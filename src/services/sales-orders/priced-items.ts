import { rupiah } from '../../utils/pdf';
import type SalesOrderItem from '../sales-order-items/model';
import { discountOf } from '../trade-promos/discount';

type Item = Pick<SalesOrderItem, 'product_name' | 'unit' | 'pack_unit' | 'pack_size' | 'quantity' | 'price' | 'normal_price'>;

/** Barang dengan harga normalnya, karena potongan promo ditulis satu baris di bawahnya */
export const toPricedItems = (items: Item[]) =>
  items.map(({ product_name, quantity, unit, pack_unit, pack_size, price, normal_price }) => ({ name: product_name, quantity, unit, pack_unit, pack_size, price: Number(normal_price ?? price) }));

/** Potongan promo di invoice. Siapa yang menanggungnya tidak pernah ditulis untuk customer */
export const toDeductions = (items: Item[], total: number): { label: string; amount: number }[] => {
  const discount = discountOf(items);
  return discount > 0 ? [{ label: 'Harga barang', amount: total + discount }, { label: 'Potongan promo', amount: -discount }] : [];
};

export const discountFacts = (items: Item[]): { label: string; value: string }[] => {
  const discount = discountOf(items);
  return discount > 0 ? [{ label: 'Potongan promo', value: rupiah(discount) }] : [];
};
