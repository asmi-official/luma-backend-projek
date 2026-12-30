import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { findBulkSellers } from '../company/business-type';
import { findAllCompanies, findCompanyById } from '../company/repository';
import { findBulkProducts } from '../products/repository';
import { readOrderLines } from '../sales-orders/lines';
import type { OrderItemInput } from '../sales-orders/types';
import { parseOrderItems } from '../sales-orders/validation';
import { describeCartPromos, findShopPromos, labelProducts, readPromoBuyer } from '../trade-promos/shop';

/** Toko online satu usaha: id-nya id company Pusat, dan isinya semua cabang yang menerima pesanan partai */
export const findShop = async (id: string, t: Transaction) => {
  const shop = isUuid(id) ? await findCompanyById(id, t) : null;
  if (!shop?.owner_id || shop.company_cabang) throw new NotFoundError('Toko tidak ditemukan');

  const branches = await findBulkSellers(await findAllCompanies({ owner_id: shop.owner_id }, [['company_name', 'ASC']], t), t);
  if (branches.length === 0) throw new NotFoundError('Toko tidak ditemukan');
  return { shop, owner_id: shop.owner_id, branches };
};

/**
 * Siapa pun yang punya link-nya bisa membuka toko, jadi kolomnya dipilih satu per satu: harga modal, jumlah stok, dan
 * pemilik usaha tidak pernah ikut.
 */
export const getShopService = (id: string) =>
  sequelize.transaction(async (t) => {
    const { shop, owner_id, branches } = await findShop(id, t);
    const branch_ids = branches.map((branch) => branch.id);
    const products = await findBulkProducts(branch_ids, undefined, t);
    const promoOf = labelProducts(await findShopPromos(branch_ids, owner_id, t));
    return {
      id: shop.id,
      name: shop.company_name,
      // sells_direct: cabang ini juga punya menu eceran di /menu/<id>
      branches: branches.map(({ id: branch_id, company_name, address, sells_direct }) => ({ id: branch_id, name: company_name, address, sells_direct })),
      products: products.map((product) => ({
        id: product.id,
        company_id: product.company_id,
        name: product.name,
        category: product.category,
        description: product.description,
        photo_url: product.photo_url,
        unit: product.unit,
        // salah satunya null: hanya dijual per satuan besar, atau hanya per satuan kecil
        price: product.bulk_price ? Number(product.bulk_price) : null,
        pack: product.pack_unit && product.pack_price ? { unit: product.pack_unit, size: product.pack_size!, price: Number(product.pack_price) } : null,
        min_order: product.min_order ?? 1,
        lead_time_days: product.lead_time_days,
        promo: promoOf.get(product.id) ?? null,
      })),
    };
  });

/** Potongan atau barang gratis untuk isi keranjang, per cabang. Pembeli yang sudah masuk dihitung sampai sisa jatahnya */
export const getCartPromosService = (id: string, input: { items?: OrderItemInput[] } | undefined, user_id: string | undefined) => {
  const amounts = parseOrderItems(input?.items);
  return sequelize.transaction(async (t) => {
    const { owner_id, branches } = await findShop(id, t);
    const branch_ids = branches.map((branch) => branch.id);
    const lines = await readOrderLines(amounts, branch_ids, t);
    return describeCartPromos(await findShopPromos(branch_ids, owner_id, t, { buyer: user_id ? await readPromoBuyer(user_id, t) : null }), lines);
  });
};
