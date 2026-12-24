import { Transaction } from 'sequelize';
import { nameKey, originId, planCopies, type Copy } from './copy-plan';
import { bulkCreateProducts, bulkUpdateCopiedProducts, findBranchProducts } from './repository';
import type Product from './model';
import type { CopyProductsInput } from './types';
import { getAllowedBranchIds, resolveBranch, resolveOwnerId, type Requester } from '../access/service';
import type Company from '../company/model';
import { findAllCompanies } from '../company/repository';
import { copyAttachments, deleteDocumentsService, isSameFile } from '../documents/service';
import { bulkCreateFlexParams, findBranchCategories } from '../flex-params/repository';
import { generateSerialNumbers } from '../naming-series/service';
import { invalid, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';

// tiap salinan ikut menggandakan file fotonya di disk
const MAX_COPIES = 1000;

type Actor = Requester & { email: string };

const parseIds = (value: unknown, field: string, label: string): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw invalid(field, `Pilih minimal 1 ${label.toLowerCase()}`);
  return [...new Set(value.map((id) => assertUuid(id, field, label)))];
};

const findTargetBranches = async (requester: Requester, owner_id: string, source_id: string, input: unknown, t: Transaction) => {
  const ids = parseIds(input, 'company_ids', 'Cabang');
  if (ids.includes(source_id)) throw invalid('company_ids', 'Cabang tujuan harus berbeda dari cabang asal');

  const [branches, allowed] = [await findAllCompanies({ id: ids, owner_id }, [], t), await getAllowedBranchIds(requester, t)];
  if (branches.length !== ids.length || (allowed && ids.some((id) => !allowed.includes(id)))) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
  return branches;
};

const findSourceProducts = async (company_id: string, product_ids: unknown, t: Transaction): Promise<Product[]> => {
  const ids = product_ids === undefined ? undefined : parseIds(product_ids, 'product_ids', 'Produk');
  const products = await findBranchProducts(company_id, ids, t);
  if (ids && products.length !== ids.length) throw new NotFoundError('Produk tidak ditemukan');
  if (products.length === 0) throw invalid('product_ids', 'Cabang asal belum punya produk');
  return products;
};

/** Id kategori di cabang tujuan untuk tiap salinan; yang belum ada dibuat dengan ikon dan warna yang sama */
const matchCategories = async (copies: Copy[], source_id: string, owner_id: string, requester: Actor, t: Transaction) => {
  const categories = await findBranchCategories([source_id, ...new Set(copies.map(({ branch }) => branch.id))], t);
  const sourceById = new Map(categories.filter((row) => row.company_id === source_id).map((row) => [row.id, row]));
  const idByName = new Map(categories.map((row) => [nameKey(row.company_id, row.value_param), row.id]));
  const missing = [];

  for (const { product, branch } of copies) {
    const source = sourceById.get(product.category_id ?? '');
    if (!source || idByName.has(nameKey(branch.id, source.value_param))) continue;

    const { type_param, value_param, description, level, icon, color_icon, color_bg_icon } = source;
    const id: string = crypto.randomUUID();
    idByName.set(nameKey(branch.id, value_param), id);
    missing.push({
      id, type_param, value_param, description, level, icon, color_icon, color_bg_icon, owner_id,
      company_id: branch.id, user_id: requester.user_id, created_by: requester.email, updated_by: requester.email,
    });
  }
  await bulkCreateFlexParams(missing, t);

  return ({ product, branch }: Copy): string | null => {
    const source = sourceById.get(product.category_id ?? '');
    return (source && idByName.get(nameKey(branch.id, source.value_param))) ?? null;
  };
};

/** Nomor SKU baru, karena SKU memuat kode cabangnya */
const reserveSkus = async (copies: Copy[], branches: Company[], owner_id: string, t: Transaction): Promise<Map<string, string>> => {
  const skus = new Map<string, string>();
  for (const { id, company_code } of branches) {
    const own = copies.filter(({ branch }) => branch.id === id);
    if (own.length === 0) continue;
    const key = { type_naming_series: 'PRODUCT', owner_id, prefix: 'PROD', year: new Date().getFullYear(), company_code } as const;
    const serials = await generateSerialNumbers(key, own.length, t);
    own.forEach((copy, index) => skus.set(copy.id, serials[index]!));
  }
  return skus;
};

/** Foto untuk tiap salinan. Foto yang isinya sudah sama tidak digandakan lagi */
const copyPhotos = async (copies: Copy[], requester: Actor, t: Transaction) => {
  const changed = copies.filter(
    ({ product, target }) => product.photo_id && !(target?.photo_id && isSameFile(product.photo_url, target.photo_url))
  );
  const photos = await copyAttachments(changed.map(({ id, product }) => ({ document_id: product.photo_id!, ref_id: id })), requester, t);
  const replacedIds = changed.flatMap(({ id, target }) => (photos.has(id) && target?.photo_id ? [target.photo_id] : []));

  const photoOf = ({ id, product, target }: Copy) => {
    const photo = photos.get(id);
    if (photo) return { photo_id: photo.id, photo_url: photo.url };
    if (target?.photo_id || product.photo_id) return { photo_id: target?.photo_id ?? null, photo_url: target?.photo_url ?? null };
    // foto tanpa dokumen adalah tautan luar, jadi cukup dipakai bersama
    return { photo_id: null, photo_url: product.photo_url ?? target?.photo_url ?? null };
  };
  return { photoOf, replacedIds };
};

const summarize = (branches: Company[], copies: Copy[], total: number) =>
  branches.map((branch) => {
    const own = copies.filter((copy) => copy.branch.id === branch.id);
    const updated = own.filter((copy) => copy.target).length;
    return { company_id: branch.id, company_name: branch.company_name, copied: own.length - updated, updated, skipped: total - own.length };
  });

/**
 * Menyalin produk satu cabang ke cabang lain. Produk yang sudah ada di cabang tujuan dilewati, atau disamakan dengan
 * asalnya bila update_existing. Stok dan status aktifnya tidak pernah ikut diubah, dan harganya hanya bila update_price,
 * karena harga bisa berbeda tiap wilayah.
 */
export const copyProductsService = async (input: CopyProductsInput, requester: Actor, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const from_company_id = assertUuid(input.from_company_id, 'from_company_id', 'Cabang asal');
  const source = await resolveBranch(requester, owner_id, from_company_id, t);
  const branches = await findTargetBranches(requester, owner_id, source.id, input.company_ids, t);
  const products = await findSourceProducts(source.id, input.product_ids, t);

  const plan = await planCopies(products, branches, t);
  const copies = input.update_existing === true ? plan : plan.filter((copy) => !copy.target);
  if (copies.length > MAX_COPIES) {
    throw invalid('product_ids', `Sekali salin maksimal ${MAX_COPIES.toLocaleString('id-ID')} produk. Kurangi produk atau cabangnya.`);
  }

  const created = copies.filter((copy) => !copy.target);
  const categoryOf = await matchCategories(copies, source.id, owner_id, requester, t);
  const skus = await reserveSkus(created, branches, owner_id, t);
  const { photoOf, replacedIds } = await copyPhotos(copies, requester, t);

  const sharedFields = (copy: Copy) => {
    const { category, unit, cost_price, sell_price, description } = copy.product;
    const origin = originId(copy.product);
    return {
      id: copy.id, name: copy.name, category, unit, cost_price, sell_price, description, ...photoOf(copy),
      category_id: categoryOf(copy), updated_by: requester.email,
      // menyalin balik ke cabang pembuatnya: produk paling awal tidak menunjuk dirinya sendiri
      source_product_id: copy.id === origin ? null : origin,
    };
  };

  await bulkUpdateCopiedProducts(copies.filter((copy) => copy.target).map(sharedFields), input.update_price === true, t);
  await bulkCreateProducts(
    created.map((copy) => ({
      ...sharedFields(copy), sku: skus.get(copy.id)!, active: copy.product.active, stock: copy.product.stock,
      owner_id, company_id: copy.branch.id, user_id: requester.user_id, created_by: requester.email,
    })),
    t
  );
  // paling akhir, supaya file lama tidak hilang kalau penyimpanan di atas gagal
  await deleteDocumentsService(replacedIds, requester.email, t);

  return summarize(branches, copies, products.length);
};
