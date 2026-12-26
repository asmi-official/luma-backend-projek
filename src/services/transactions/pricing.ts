import type { DiscountType } from '../promos/model';

type PricedProduct = { sell_price: string | number; promo_discount?: string | null };
type RunningPromo = { discount_type: DiscountType; discount_value: string };

/** Harga satuan setelah promo; sama dengan harga normal kalau promonya tidak membuatnya lebih murah */
export const getPromoPrice = (product: PricedProduct, promo: RunningPromo | undefined): number => {
  const normal = Number(product.sell_price);
  if (!promo) return normal;

  const isSpecial = promo.discount_type === 'special_price';
  if (isSpecial && (product.promo_discount === null || product.promo_discount === undefined)) return normal;

  const value = Number(isSpecial ? product.promo_discount : promo.discount_value);
  let price = value;
  if (promo.discount_type === 'percentage') price = Math.max(0, Math.round((normal * (100 - value)) / 100));
  if (promo.discount_type === 'fixed') price = Math.max(0, normal - value);
  return price < normal ? price : normal;
};

/** Rupiah bulat, karena QRIS tidak menerima sen. `tax_rate` = persen pajak cabangnya; Kasir menghitungnya dengan cara yang sama */
export const getTotals = (items: { quantity: number; normal_price: number; price: number }[], tax_rate: number) => {
  const subtotal = Math.round(items.reduce((sum, item) => sum + item.price * item.quantity, 0));
  const normal = Math.round(items.reduce((sum, item) => sum + item.normal_price * item.quantity, 0));
  const tax = Math.round((subtotal * tax_rate) / 100);
  return { subtotal, discount: normal - subtotal, tax_rate, tax, total: subtotal + tax };
};
