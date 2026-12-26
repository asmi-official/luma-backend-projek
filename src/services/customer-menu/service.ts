import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { findCompanyById } from '../company/repository';
import { findMenuProducts } from '../products/repository';
import { findActivePromos } from '../promos/repository';
import { getPromoPrice } from '../transactions/pricing';

/**
 * Menu satu cabang untuk pelanggan. Siapa pun yang punya link-nya bisa membukanya, jadi kolomnya dipilih satu per satu:
 * harga modal, jumlah stok, SKU, dan pemilik usaha tidak pernah ikut.
 */
export const getCustomerMenuService = async (company_id: string, t: Transaction) => {
  const branch = isUuid(company_id) ? await findCompanyById(company_id, t) : null;
  if (!branch) throw new NotFoundError('Menu tidak ditemukan');

  const products = await findMenuProducts(company_id, t);
  // harga promonya dihitung seperti di Kasir, supaya pelanggan membayar harga yang ia lihat
  const promoIds = [...new Set(products.flatMap((product) => product.promo_id ?? []))];
  const promos = promoIds.length > 0 ? await findActivePromos({ id: promoIds, company_id }, t) : [];
  const promoById = new Map(promos.map((promo) => [promo.id, promo]));

  return {
    branch: {
      name: branch.company_name,
      address: branch.address,
      open_time: branch.open_time,
      close_time: branch.close_time,
      tax_rate: Number(branch.tax_rate),
    },
    products: products.map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      description: product.description,
      photo_url: product.photo_url,
      normal_price: Number(product.sell_price),
      price: getPromoPrice(product, promoById.get(product.promo_id ?? '')),
      is_available: product.stock > 0,
    })),
  };
};
