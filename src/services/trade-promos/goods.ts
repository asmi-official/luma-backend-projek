import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { findMaterialNames, findStockedMaterials } from '../inventory/repository';
import { findProductsByIds } from '../products/repository';
import type TradePromo from './model';
import type { FreeGoods, PromoProduct } from './model';
import type { ParsedPromo } from './validation';

const MATERIAL_LIMIT = 20;

/** Bahan yang masih ada di Inventory satu cabang, untuk dipilih sebagai barang gratis */
export const getPromoMaterialsService = (requester: JwtPayload, { company_id, search }: { company_id?: string; search?: string }) =>
  sequelize.transaction(async (t) => {
    const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), company_id, t);
    return findStockedMaterials(branch.id, { search: search?.trim(), limit: MATERIAL_LIMIT }, t);
  });

/** Nama dan satuan bahannya dari Inventory, bukan dari yang mengisi form */
const readFreeGoods = async (goods: NonNullable<ParsedPromo['free_goods']>, company_id: string, products: Map<string, PromoProduct>, t: Transaction): Promise<FreeGoods> => {
  if (goods.source === 'other') return { id: null, ...goods };
  if (goods.source === 'product') {
    const product = products.get(goods.id);
    if (!product) throw invalid('free_product_id', 'Barang gratisnya tidak ada di cabang ini');
    return product;
  }
  const [material] = await findStockedMaterials(company_id, { names: [goods.name.toLowerCase()], limit: 1 }, t);
  if (!material) throw invalid('free_product_id', 'Bahannya tidak ada di Inventory cabang ini');
  return { id: null, name: material.name, unit: material.unit, source: 'material' };
};

/** Barang yang dibeli dan barang gratisnya, disalin nama dan satuannya */
export const readPromoGoods = async ({ product_ids, free_goods }: ParsedPromo, company_id: string, owner_id: string, t: Transaction) => {
  const ids = [...new Set([...product_ids, ...(free_goods?.source === 'product' ? [free_goods.id] : [])])];
  const own = (await findProductsByIds(ids, owner_id, t)).filter((product) => product.company_id === company_id);
  const products = new Map(own.map(({ id, name, unit }): [string, PromoProduct] => [id, { id, name, unit }]));
  if (product_ids.some((id) => !products.has(id))) throw invalid('product_ids', 'Ada barang yang tidak ada di cabang ini');
  return { products: product_ids.map((id) => products.get(id)!), free_product: free_goods && (await readFreeGoods(free_goods, company_id, products, t)) };
};

/** Barang gratis yang sudah dihapus tidak bisa dijanjikan lagi di SO baru. Yang stoknya tidak dicatat selalu bisa */
export const assertFreeGoodsExist = async ({ name, company_id, owner_id, free_product }: TradePromo, t: Transaction): Promise<void> => {
  if (!free_product || (free_product.id === null && free_product.source === 'other')) return;
  const found =
    free_product.id === null
      ? await findStockedMaterials(company_id, { names: [free_product.name.toLowerCase()], limit: 1 }, t)
      : await findProductsByIds([free_product.id], owner_id, t);
  if (found.length === 0) throw new ConflictError(`Barang gratis di ${name} sudah dihapus dari ${free_product.id === null ? 'Inventory' : 'Produk'}`);
};

const isMaterial = ({ free_product }: TradePromo): boolean => free_product?.id === null && free_product.source === 'material';

/** Untuk banyak promo sekaligus: promo yang bahan gratisnya sudah dihapus dari Inventory */
export const findPromosWithoutMaterial = async (promos: TradePromo[], t: Transaction): Promise<Set<string>> => {
  const rows = promos.filter(isMaterial).map(({ id, company_id, free_product }) => ({ id, company_id, name: free_product!.name.toLowerCase() }));
  if (rows.length === 0) return new Set();
  const found = await findMaterialNames([...new Set(rows.map(({ company_id }) => company_id))], [...new Set(rows.map(({ name }) => name))], t);
  const keys = new Set(found.map(({ company_id, name }) => `${company_id}:${name}`));
  return new Set(rows.filter(({ company_id, name }) => !keys.has(`${company_id}:${name}`)).map(({ id }) => id));
};
