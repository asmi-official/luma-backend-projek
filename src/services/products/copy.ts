import { Transaction } from 'sequelize';
import { bulkCreateProducts, bulkUpdateCopiedProducts, findBranchProducts, findProductIdentities } from './repository';
import type Product from './model';
import type { CopyProductsInput } from './types';
import { parseIds, resolveCopyBranches, summarizeCopies, type CopyActor } from '../access/copy-branches';
import type Company from '../company/model';
import { copyAttachments, deleteDocumentsService, isSameFile } from '../documents/service';
import { matchBranchCategories } from '../flex-params/copy-categories';
import { generateSerialNumbers } from '../naming-series/service';
import { notifyProductCopy } from '../notifications/events';
import { invalid, NotFoundError } from '../../utils/app-error';
import { planCopies, sourceIdOf, type Copy, type Identity } from '../../utils/copy-plan';

// tiap salinan ikut menggandakan file fotonya di disk
const MAX_COPIES = 1000;

type ProductCopy = Copy<Product, Company>;
type CategoryCheck = (product: Product, branch: Company) => boolean;

const identify: Identity<Product> = (row) => ({ name: row.name, source_id: row.source_product_id });

const findSourceProducts = async (company_id: string, product_ids: unknown, t: Transaction): Promise<Product[]> => {
  const ids = product_ids === undefined ? undefined : parseIds(product_ids, 'product_ids', 'Produk');
  const products = await findBranchProducts(company_id, ids, t);
  if (ids && products.length !== ids.length) throw new NotFoundError('Produk tidak ditemukan');
  if (products.length === 0) throw invalid('product_ids', 'Cabang asal belum punya produk');
  return products;
};

/** Nomor SKU baru, karena SKU memuat kode cabangnya */
const reserveSkus = async (copies: ProductCopy[], branches: Company[], owner_id: string, t: Transaction): Promise<Map<string, string>> => {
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
const copyPhotos = async (copies: ProductCopy[], requester: CopyActor, t: Transaction) => {
  const changed = copies.filter(
    ({ source: product, target }) => product.photo_id && !(target?.photo_id && isSameFile(product.photo_url, target.photo_url))
  );
  const photos = await copyAttachments(changed.map(({ id, source: product }) => ({ document_id: product.photo_id!, ref_id: id })), requester, t);
  const replacedIds = changed.flatMap(({ id, target }) => (photos.has(id) && target?.photo_id ? [target.photo_id] : []));

  const photoOf = ({ id, source: product, target }: ProductCopy) => {
    const photo = photos.get(id);
    if (photo) return { photo_id: photo.id, photo_url: photo.url };
    if (target?.photo_id || product.photo_id) return { photo_id: target?.photo_id ?? null, photo_url: target?.photo_url ?? null };
    // foto tanpa dokumen adalah tautan luar, jadi cukup dipakai bersama
    return { photo_id: null, photo_url: product.photo_url ?? target?.photo_url ?? null };
  };
  return { photoOf, replacedIds };
};

/** Jumlah produk per nama kategori, urut abjad */
const countByCategory = (products: Product[]): { name: string; products: number }[] => {
  const counts = new Map<string, number>();
  for (const { category } of products) counts.set(category, (counts.get(category) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, products: count })).sort((a, b) => a.name.localeCompare(b.name));
};

/** Hasil per cabang, ditambah produk yang dilewati karena kategorinya belum ada di sana */
const summarizeProductCopies = (branches: Company[], copies: ProductCopy[], products: Product[], hasCategory: CategoryCheck) =>
  summarizeCopies(branches, copies, products.length).map((result, index) => {
    const rejected = products.filter((product) => !hasCategory(product, branches[index]!));
    return { ...result, without_category: rejected.length, missing_categories: countByCategory(rejected) };
  });

/**
 * Menyalin produk satu cabang ke cabang lain. Produk yang sudah ada di cabang tujuan dilewati, atau disamakan dengan
 * asalnya bila update_existing. Stok dan status aktifnya tidak pernah ikut diubah, dan harganya hanya bila update_price,
 * karena harga bisa berbeda tiap wilayah. Produk yang kategorinya belum ada di cabang tujuan dilewati.
 */
export const copyProductsService = async (input: CopyProductsInput, requester: CopyActor, t: Transaction) => {
  const { owner_id, source, branches } = await resolveCopyBranches(input, requester, t);
  const products = await findSourceProducts(source.id, input.product_ids, t);

  const existing = await findProductIdentities(branches.map((branch) => branch.id), t);
  const updates = input.update_existing === true;
  const categoryOf = await matchBranchCategories(source.id, branches, t);
  const hasCategory: CategoryCheck = (product, branch) => categoryOf(product.category_id, branch) !== null;
  // disaring sebelum direncanakan, supaya produk yang dilewati tidak ikut memesan atau membebaskan nama
  const plan = branches.flatMap((branch) =>
    planCopies(products.filter((product) => hasCategory(product, branch)), [branch], existing, identify, updates)
  );
  const copies = updates ? plan : plan.filter((copy) => !copy.target);
  if (copies.length > MAX_COPIES) {
    throw invalid('product_ids', `Sekali salin maksimal ${MAX_COPIES.toLocaleString('id-ID')} produk. Kurangi produk atau cabangnya.`);
  }

  const created = copies.filter((copy) => !copy.target);
  const skus = await reserveSkus(created, branches, owner_id, t);
  const { photoOf, replacedIds } = await copyPhotos(copies, requester, t);

  const sharedFields = (copy: ProductCopy) => {
    const { unit, cost_price, sell_price, description } = copy.source;
    const category = categoryOf(copy.source.category_id, copy.branch)!;
    return {
      id: copy.id, name: copy.name, category: category.value_param, unit, cost_price, sell_price, description, ...photoOf(copy),
      category_id: category.id, source_product_id: sourceIdOf(copy, identify), updated_by: requester.email,
    };
  };

  await bulkUpdateCopiedProducts(copies.filter((copy) => copy.target).map(sharedFields), input.update_price === true, t);
  await bulkCreateProducts(
    created.map((copy) => ({
      ...sharedFields(copy), sku: skus.get(copy.id)!, active: copy.source.active, stock: copy.source.stock,
      owner_id, company_id: copy.branch.id, user_id: requester.user_id, created_by: requester.email,
    })),
    t
  );
  const results = summarizeProductCopies(branches, copies, products, hasCategory);
  await notifyProductCopy(source, { owner_id, user_id: requester.user_id }, results, t);
  // paling akhir, supaya file lama tidak hilang kalau penyimpanan di atas gagal
  await deleteDocumentsService(replacedIds, requester.email, t);

  return results;
};
