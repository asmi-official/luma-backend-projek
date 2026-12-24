import { Transaction } from 'sequelize';
import { bulkCreateProducts, findBranchProducts, findProductNames } from './repository';
import type Product from './model';
import type { ProductCreationAttributes } from './model';
import type { CopyProductsInput } from './types';
import { getAllowedBranchIds, resolveBranch, resolveOwnerId, type Requester } from '../access/service';
import type Company from '../company/model';
import { findAllCompanies } from '../company/repository';
import { copyAttachments } from '../documents/service';
import { bulkCreateFlexParams, findBranchCategories } from '../flex-params/repository';
import { generateSerialNumbers } from '../naming-series/service';
import { invalid, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';

// tiap salinan ikut menggandakan file fotonya di disk
const MAX_COPIES = 1000;

type Actor = Requester & { email: string };
type Copy = { id: string; product: Product; branch: Company };

/** Nama produk dan kategori dianggap sama tanpa membedakan huruf besar/kecil, seperti saat dibuat manual */
const nameKey = (company_id: string | null, name: string): string => `${company_id}:${name.trim().toLowerCase()}`;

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

/** Yang namanya sudah ada di cabang tujuan dilewati, jadi menyalin ulang hanya menambah yang kurang */
const planCopies = async (products: Product[], branches: Company[], t: Transaction): Promise<Copy[]> => {
  const existing = await findProductNames(branches.map((branch) => branch.id), t);
  const taken = new Set(existing.map((product) => nameKey(product.company_id, product.name)));
  return branches.flatMap((branch) =>
    products
      .filter((product) => !taken.has(nameKey(branch.id, product.name)))
      .map((product) => ({ id: crypto.randomUUID() as string, product, branch }))
  );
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

const copyPhotos = async (copies: Copy[], requester: Actor, t: Transaction) => {
  const items = copies.flatMap(({ id, product }) => (product.photo_id ? [{ document_id: product.photo_id, ref_id: id }] : []));
  const photos = await copyAttachments(items, requester, t);
  return ({ id, product }: Copy) => {
    const photo = photos.get(id);
    // foto tanpa dokumen adalah tautan luar, jadi cukup dipakai bersama
    return { photo_id: photo?.id ?? null, photo_url: photo?.url ?? (product.photo_id ? null : product.photo_url) };
  };
};

/** Menyalin produk satu cabang ke cabang lain. Setelah disalin, tiap cabang mengatur harga dan stoknya sendiri. */
export const copyProductsService = async (input: CopyProductsInput, requester: Actor, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const from_company_id = assertUuid(input.from_company_id, 'from_company_id', 'Cabang asal');
  const source = await resolveBranch(requester, owner_id, from_company_id, t);
  const branches = await findTargetBranches(requester, owner_id, source.id, input.company_ids, t);
  const products = await findSourceProducts(source.id, input.product_ids, t);

  const copies = await planCopies(products, branches, t);
  if (copies.length > MAX_COPIES) {
    throw invalid('product_ids', `Sekali salin maksimal ${MAX_COPIES.toLocaleString('id-ID')} produk. Kurangi produk atau cabangnya.`);
  }

  const categoryOf = await matchCategories(copies, source.id, owner_id, requester, t);
  const skus = await reserveSkus(copies, branches, owner_id, t);
  const photoOf = await copyPhotos(copies, requester, t);

  await bulkCreateProducts(
    copies.map((copy): ProductCreationAttributes => {
      const { name, category, unit, cost_price, sell_price, stock, description, active } = copy.product;
      return {
        id: copy.id, sku: skus.get(copy.id)!, name, category, unit, cost_price, sell_price, description, active,
        stock: input.copy_stock === true ? stock : 0,
        category_id: categoryOf(copy), ...photoOf(copy), owner_id, company_id: copy.branch.id,
        user_id: requester.user_id, created_by: requester.email, updated_by: requester.email,
      };
    }),
    t
  );

  return branches.map((branch) => {
    const copied = copies.filter((copy) => copy.branch.id === branch.id).length;
    return { company_id: branch.id, company_name: branch.company_name, copied, skipped: products.length - copied };
  });
};
