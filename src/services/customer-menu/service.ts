import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { findBulkSellers, sellsDirectly } from '../company/business-type';
import { findCompanyById, findPusatByOwner } from '../company/repository';
import { getCustomerPaymentMethods } from '../payment-methods/service';
import { withMakeable } from '../products/makeable';
import { findMenuProducts } from '../products/repository';
import type Promo from '../promos/model';
import { findActivePromos } from '../promos/repository';
import { getPromoPrice } from '../transactions/pricing';

/** Cabang dari QR code yang dipindai pelanggan */
export const findMenuBranch = async (company_id: string, t: Transaction) => {
  const branch = isUuid(company_id) ? await findCompanyById(company_id, t) : null;
  if (!branch?.owner_id) throw new NotFoundError('Menu tidak ditemukan');
  return { ...branch.get(), owner_id: branch.owner_id };
};

/** Toko partai usaha ini, kalau cabangnya menerima pesanan partai; satu QR code cukup untuk eceran dan partai */
const findBulkShopId = async (company_id: string, owner_id: string, t: Transaction): Promise<string | null> => {
  const branch = await findCompanyById(company_id, t);
  const [seller] = branch ? await findBulkSellers([branch], t) : [];
  return seller ? ((await findPusatByOwner(owner_id, t))?.id ?? null) : null;
};

/** Untuk label di menu; null kalau promonya tidak membuat produknya lebih murah */
const toMenuPromo = (promo: Promo | undefined, isCheaper: boolean) => {
  if (!promo || !isCheaper) return null;
  const { name, discount_type, discount_value, end_date, start_time, end_time } = promo;
  return { name, discount_type, discount_value: Number(discount_value), end_date, start_time, end_time };
};

/**
 * Menu satu cabang untuk pelanggan. Siapa pun yang punya link-nya bisa membukanya, jadi kolomnya dipilih satu per satu:
 * harga modal, jumlah stok, SKU, dan pemilik usaha tidak pernah ikut.
 */
export const getCustomerMenuService = async (company_id: string, t: Transaction) => {
  const branch = await findMenuBranch(company_id, t);

  const sells_direct = await sellsDirectly(branch, t);
  const products = sells_direct ? await withMakeable(await findMenuProducts(company_id, t), t) : [];
  // harga promonya dihitung seperti di Kasir, supaya pelanggan membayar harga yang ia lihat
  const promoIds = [...new Set(products.flatMap((product) => product.promo_id ?? []))];
  const promos = promoIds.length > 0 ? await findActivePromos({ id: promoIds, company_id }, t) : [];
  const promoById = new Map(promos.map((promo) => [promo.id, promo]));

  return {
    // kosong berarti belum bisa memesan dari HP, hanya melihat menu
    payment_methods: await getCustomerPaymentMethods(branch.owner_id, t),
    shop_id: await findBulkShopId(branch.id, branch.owner_id, t),
    // false = cabang Supply Chain: halaman menu langsung membuka tokonya
    sells_direct,
    branch: {
      name: branch.company_name,
      address: branch.address,
      open_time: branch.open_time,
      close_time: branch.close_time,
      tax_rate: Number(branch.tax_rate),
    },
    products: products.map((product) => {
      const promo = promoById.get(product.promo_id ?? '');
      const normal_price = Number(product.sell_price);
      const price = getPromoPrice(product, promo);
      return {
        id: product.id,
        name: product.name,
        category: product.category,
        description: product.description,
        photo_url: product.photo_url,
        normal_price,
        price,
        promo: toMenuPromo(promo, price < normal_price),
        is_available: product.stock > 0,
      };
    }),
  };
};
