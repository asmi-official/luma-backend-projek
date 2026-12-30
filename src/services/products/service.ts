import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createProduct,
  findAllProducts,
  countProductsByActive,
  findProductById,
  findProductByName,
  findProductsByIds,
  findProductsByPromoId,
  findProductsWithOtherPromo,
  bulkUpdateProductPromo,
  updateProduct,
  deleteProduct,
} from './repository';
import { generateSerialNumber } from '../naming-series/service';
import { assertBranchAccess, assertSameBranch, branchCondition, resolveBranch, resolveOwnerId } from '../access/service';
import { deleteDocumentService, saveAttachment } from '../documents/service';
import { findFlexParamById } from '../flex-params/repository';
import Promo from '../promos/model';
import { NotFoundError, ConflictError, BadRequestError, invalid } from '../../utils/app-error';
import { assertCanBeMadeToOrder, assertDeletable, readStockCorrection } from './guards';
import { startAutoCost, syncProductCosts, withCostState } from './costing';
import { readRecipe, withMakeable } from './makeable';
import { parseSupply } from './supply';
import { CreateProductInput, UpdateProductInput } from './types';

// request multipart/form-data mengirim semua nilai sebagai string, jadi "false" / "0"
// harus dinormalkan — kalau tidak, string "false" dianggap truthy dan tersimpan sebagai true
const toBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return !['false', '0', '', 'null'].includes(value.toLowerCase().trim());
  return Boolean(value);
};

const MAX_EXTRA_COST = 1e10;

/** Yang tidak dikirim tidak berubah */
const parseCosting = ({ auto_cost, extra_cost }: Pick<UpdateProductInput, 'auto_cost' | 'extra_cost'>) => {
  const extra = Number(extra_cost || 0);
  if (!Number.isInteger(extra) || extra < 0 || extra >= MAX_EXTRA_COST) throw invalid('extra_cost', 'Biaya lain harus dalam rupiah, minimal 0');
  return { ...(auto_cost !== undefined && { auto_cost: toBoolean(auto_cost) }), ...(extra_cost !== undefined && { extra_cost: extra }) };
};

// kategori harus dari cabang yang sama dengan produknya
const assertBranchCategory = async (
  category_id: string,
  product: { owner_id: string; company_id: string | null },
  t: Transaction
): Promise<void> => {
  const category = await findFlexParamById(category_id, t);
  if (
    category?.type_param !== 'CATEGORY_OWNER' ||
    category.owner_id !== product.owner_id ||
    category.company_id !== product.company_id
  ) {
    throw new NotFoundError('Kategori tidak ditemukan');
  }
};

export const createProductService = async (
  input: CreateProductInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
  file?: Express.Multer.File
) => {
  if (!input.name) throw new BadRequestError('Validasi gagal', [{ field: 'name', message: 'Nama produk wajib diisi' }]);
  if (!input.category) throw new BadRequestError('Validasi gagal', [{ field: 'category', message: 'Kategori wajib diisi' }]);
  if (!input.category_id) throw new BadRequestError('Validasi gagal', [{ field: 'category_id', message: 'Category ID wajib diisi' }]);
  if (!input.unit) throw new BadRequestError('Validasi gagal', [{ field: 'unit', message: 'Satuan wajib diisi' }]);

  const owner_id = await resolveOwnerId(requester, t);
  const { id: company_id, company_code } = await resolveBranch(requester, owner_id, input.company_id, t);
  await assertBranchCategory(input.category_id, { owner_id, company_id }, t);

  const duplicate = await findProductByName(input.name, company_id, t);
  if (duplicate) {
    throw new ConflictError('Nama produk sudah digunakan', [
      { field: 'name', message: 'Nama produk sudah digunakan' },
    ]);
  }

  const currentYear = new Date().getFullYear();
  const sku = await generateSerialNumber('PRODUCT', owner_id, 'PROD', currentYear, company_code, t);
  const id = crypto.randomUUID();

  const photo = await saveAttachment(
    file,
    { id: null, url: null },
    { ref_id: id, ref_type: 'FILE_PRODUCT', user_id: requester.user_id, email: requester.email },
    t
  );

  return createProduct(
    {
      id,
      sku,
      name: input.name,
      category: input.category,
      category_id: input.category_id,
      unit: input.unit,
      cost_price: Number(input.cost_price ?? 0),
      ...parseCosting(input),
      sell_price: Number(input.sell_price ?? 0),
      made_to_order: toBoolean(input.made_to_order),
      stock: toBoolean(input.made_to_order) ? 0 : Number(input.stock ?? 0),
      ...parseSupply(input, { unit: input.unit }),
      description: input.description ?? null,
      active: input.active !== undefined ? toBoolean(input.active) : true,
      photo_id: photo.id,
      photo_url: photo.url,
      user_id: requester.user_id,
      owner_id,
      company_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );
};

export const getAllProductsService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const owner_id = await resolveOwnerId(requester, t);

  // search dicari ke name ATAU sku (iLike = tidak peduli huruf besar/kecil).
  // digabung sebagai [Op.and] supaya tidak menimpa kondisi dari `filter`
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    [Op.and]: [
      await branchCondition(requester, 'company_id', t),
      ...(keyword
        ? [{ [Op.or]: [{ name: { [Op.iLike]: `%${keyword}%` } }, { sku: { [Op.iLike]: `%${keyword}%` } }] }]
        : []),
    ],
  };

  const { rows, count } = await findAllProducts(effectiveWhere, order, page, limit, t);

  // ringkasan aktif/tidak aktif dihitung tanpa kondisi `active` dari filter user,
  // supaya saat user memfilter active=true angka total_inactive tidak jadi 0
  const { active: _active, ...whereWithoutActive } = effectiveWhere as Record<string, unknown>;
  const summary = await countProductsByActive(whereWithoutActive as WhereOptions, t);

  return { rows: await withCostState(await withMakeable(rows, t), t), count, ...summary };
};

export const getProductByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const product = await findProductById(id, t);

  if (!product || product.owner_id !== owner_id) {
    throw new NotFoundError('Produk tidak ditemukan');
  }
  await assertBranchAccess(requester, product.company_id, t, 'Produk tidak ditemukan');

  return product;
};

export const getProductDetailService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) =>
  (await withCostState(await withMakeable([await getProductByIdService(id, requester, t)], t), t))[0]!;

export const getProductRecipeService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) =>
  readRecipe((await getProductByIdService(id, requester, t)).id, t);

export const updateProductService = async (
  id: string,
  input: UpdateProductInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
  file?: Express.Multer.File
) => {
  const product = await getProductByIdService(id, requester, t);
  const { owner_id, company_id } = product;
  assertSameBranch(company_id, input.company_id);

  if (input.name && input.name !== product.name) {
    const duplicate = await findProductByName(input.name, company_id, t, id);
    if (duplicate) {
      throw new ConflictError('Nama produk sudah digunakan', [
        { field: 'name', message: 'Nama produk sudah digunakan' },
      ]);
    }
  }

  if (input.category_id && input.category_id !== product.category_id) {
    await assertBranchCategory(input.category_id, { owner_id, company_id }, t);
  }

  const made_to_order = input.made_to_order === undefined ? product.made_to_order : toBoolean(input.made_to_order);
  if (made_to_order && !product.made_to_order) await assertCanBeMadeToOrder(product, t);
  const costing = parseCosting(input);
  const auto_cost = costing.auto_cost ?? product.auto_cost;
  const photo = await saveAttachment(
    file,
    { id: product.photo_id, url: product.photo_url },
    { ref_id: id, ref_type: 'FILE_PRODUCT', user_id: requester.user_id, email: requester.email },
    t
  );

  await updateProduct(
    id,
    {
      name: input.name,
      category: input.category,
      category_id: input.category_id,
      unit: input.unit,
      description: input.description,
      cost_price: input.cost_price !== undefined && !auto_cost ? Number(input.cost_price) : product.cost_price,
      ...costing,
      sell_price: input.sell_price !== undefined ? Number(input.sell_price) : product.sell_price,
      made_to_order,
      // yang dibuat saat dipesan mengirim jumlah hitungan, bukan stoknya
      ...(!made_to_order && (await readStockCorrection(product, input, requester.email, t))),
      ...parseSupply(input, product),
      ...(input.active !== undefined && { active: toBoolean(input.active) }),
      photo_id: photo.id,
      photo_url: photo.url,
      updated_by: requester.email,
    },
    t
  );

  if (auto_cost && !product.auto_cost) await startAutoCost([await getProductByIdService(id, requester, t)], t);
  else if (auto_cost) await syncProductCosts([id], t);

  return getProductDetailService(id, requester, t);
};

// 1 produk tidak boleh terikat 2 promo yang sama-sama berjalan.
// promo berstatus Selesai / Nonaktif tidak dihitung bentrok karena tidak jalan,
// jadi produknya boleh dipindah ke promo ini
const assertNotInRunningPromo = async (
  productIds: string[],
  promo: { id: string; owner_id: string },
  t: Transaction
): Promise<void> => {
  const products = await findProductsWithOtherPromo(productIds, promo.owner_id, promo.id, t);
  if (products.length === 0) return;

  const promoIds = Array.from(new Set(products.map((p) => p.promo_id).filter((id): id is string => !!id)));
  const runningPromos = await Promo.findAll({
    where: { id: promoIds, status: ['Aktif', 'Terjadwal'] },
    attributes: ['id', 'name', 'status'],
    transaction: t,
  });
  const promoById = new Map(runningPromos.map((running) => [running.id, running]));

  const conflicts = products.flatMap((product) => {
    const running = product.promo_id ? promoById.get(product.promo_id) : undefined;
    return running
      ? [{ field: 'products', message: `${product.name} sedang dipakai promo "${running.name}" (${running.status})` }]
      : [];
  });
  if (conflicts.length > 0) {
    throw new ConflictError('Ada produk yang masih terikat promo lain yang sedang berjalan', conflicts);
  }
};

// sync produk yang terikat 1 promo: daftar yang dikirim jadi acuan penuh.
// produk yang sebelumnya pakai promo ini tapi TIDAK ada di daftar baru
// akan dikosongkan promo_id & promo_discount-nya (promonya dilepas, datanya tidak dihapus).
// contoh: sebelumnya [1,2,3,4] lalu dikirim [1,2,3,5] → produk 4 dilepas, produk 5 ditambah
export const syncProductPromoService = async (
  promo: { id: string; owner_id: string; company_id: string | null },
  items: { id: string; promo_discount?: number | string | null }[],
  requester: { email: string },
  t: Transaction
) => {
  const { id: promo_id, owner_id, company_id } = promo;

  if (!Array.isArray(items)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'products', message: 'products harus berupa array' },
    ]);
  }

  // id duplikat dirapikan dulu, yang terakhir menang
  const itemMap = new Map(items.map((item) => [item.id, item]));
  const targetIds = Array.from(itemMap.keys());

  // semua produk yang dikirim wajib ada & dari cabang yang sama dengan promonya
  const foundProducts = await findProductsByIds(targetIds, owner_id, t);
  const foundIds = new Set(foundProducts.filter((p) => p.company_id === company_id).map((p) => p.id));

  const missingIds = targetIds.filter((id) => !foundIds.has(id));
  if (missingIds.length > 0) {
    throw new NotFoundError(`Produk tidak ditemukan: ${missingIds.join(', ')}`);
  }

  await assertNotInRunningPromo(targetIds, promo, t);

  // produk yang sebelumnya pakai promo ini tapi tidak ada di daftar baru → dilepas
  const currentProducts = await findProductsByPromoId(promo_id, owner_id, t);
  const releasedIds = currentProducts
    .map((p) => p.id)
    .filter((id) => !itemMap.has(id));

  if (releasedIds.length > 0) {
    await bulkUpdateProductPromo(
      releasedIds.map((id) => ({ id, promo_id: null, promo_discount: null })),
      requester.email,
      t
    );
  }

  if (targetIds.length > 0) {
    await bulkUpdateProductPromo(
      targetIds.map((id) => {
        const discount = itemMap.get(id)!.promo_discount;
        return {
          id,
          promo_id,
          promo_discount:
            discount === undefined || discount === null || discount === ''
              ? null
              : String(Number(discount)),
        };
      }),
      requester.email,
      t
    );
  }

  return {
    promo_id,
    attached: targetIds.length,
    released: releasedIds.length,
    products: await findProductsByPromoId(promo_id, owner_id, t),
  };
};

export const deleteProductService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const product = await getProductByIdService(id, requester, t);
  await assertDeletable(id, t);

  if (product.photo_id) {
    await deleteDocumentService(product.photo_id, requester.email, t);
  }

  await deleteProduct(id, requester.email, t);
};
