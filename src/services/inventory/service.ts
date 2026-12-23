import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createInventory,
  findAllInventories,
  findInventoryById,
  countInventorySummary,
  lockInventory,
  updateInventory,
  deleteInventory,
} from './repository';
import { ADJUSTMENT_TYPES, STATUS_DOCUMENTS, STOCK_OUT } from './model';
import { resolveOwnerId } from '../products/service';
import { findProductById, lockProducts, updateProduct } from '../products/repository';
import { findIngredientById, lockIngredients, updateIngredient } from '../ingredients/repository';
import { findCompanyById } from '../company/repository';
import { NotFoundError, BadRequestError } from '../../utils/app-error';
import { assertUuid, formatQuantity, parseQuantity, roundQuantity } from '../../utils/quantity';
import { CreateInventoryInput, UpdateInventoryInput } from './types';

type StockTarget = { product_id: string | null; ingredient_id: string | null };

// dokumen harus menunjuk tepat satu: produk atau bahan baku
const resolveTarget = (input: { product_id?: string | null; ingredient_id?: string | null }): StockTarget => {
  if (Boolean(input.product_id) === Boolean(input.ingredient_id)) {
    const message = 'Pilih salah satu: produk atau bahan';
    throw new BadRequestError('Validasi gagal', [{ field: 'product_id', message }]);
  }

  return input.product_id
    ? { product_id: assertUuid(input.product_id, 'product_id', 'Produk'), ingredient_id: null }
    : { product_id: null, ingredient_id: assertUuid(input.ingredient_id, 'ingredient_id', 'Bahan') };
};

// jumlah stok dikirim bisa berupa string (form-data). stok produk dihitung per satuan utuh
const toStock = (value: unknown, target: StockTarget): number => {
  const num = parseQuantity(value, 'stock');

  if (target.product_id && !Number.isInteger(num)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'stock', message: 'Jumlah stok produk harus berupa angka bulat' },
    ]);
  }

  return num;
};

const toAdjustmentType = (value: string): string => {
  const type = value.trim();

  if (!ADJUSTMENT_TYPES.includes(type)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'type_of_adjustment', message: `Tipe penyesuaian harus salah satu dari: ${ADJUSTMENT_TYPES.join(', ')}` },
    ]);
  }

  return type;
};

// produk/bahan & cabang wajib milik owner yang sama.
// milik owner lain diperlakukan seperti tidak ada, supaya id orang lain tidak bisa ditebak
const assertOwnedRefs = async (
  target: StockTarget,
  company_id: string,
  owner_id: string,
  t: Transaction
): Promise<void> => {
  if (target.product_id) {
    const product = await findProductById(target.product_id, t);
    if (!product || product.owner_id !== owner_id) throw new NotFoundError('Produk tidak ditemukan');
  } else {
    const ingredient = await findIngredientById(target.ingredient_id!, t);
    if (!ingredient || ingredient.owner_id !== owner_id) throw new NotFoundError('Bahan tidak ditemukan');
  }

  const company = await findCompanyById(assertUuid(company_id, 'company_id', 'Cabang'), t);
  if (!company || company.owner_id !== owner_id) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
};

// dokumen Selesai mengubah stok. barisnya dikunci supaya penyesuaian dan
// penjualan yang bersamaan tidak saling menimpa
const applyToStock = async (
  doc: StockTarget & { type_of_adjustment: string; stock: number },
  requester: { email: string },
  owner_id: string,
  t: Transaction
): Promise<void> => {
  const [row] = doc.product_id
    ? await lockProducts([doc.product_id], owner_id, t)
    : await lockIngredients([doc.ingredient_id!], owner_id, t);
  if (!row) throw new NotFoundError(doc.product_id ? 'Produk tidak ditemukan' : 'Bahan tidak ditemukan');

  const stock = roundQuantity(row.stock + (doc.type_of_adjustment === STOCK_OUT ? -doc.stock : doc.stock));
  if (stock < 0) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'stock', message: `Jumlah melebihi stok saat ini (${formatQuantity(row.stock)})` },
    ]);
  }

  const data = { stock, updated_by: requester.email };
  if (doc.product_id) await updateProduct(row.id, data, t);
  else await updateIngredient(row.id, data, t);
};

export const createInventoryService = async (
  input: CreateInventoryInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const errors: { field: string; message: string }[] = [];
  if (!input.product_id && !input.ingredient_id) {
    errors.push({ field: 'product_id', message: 'Produk atau bahan wajib diisi' });
  }
  if (!input.company_id) errors.push({ field: 'company_id', message: 'Cabang wajib diisi' });
  if (!input.type_of_adjustment?.trim()) {
    errors.push({ field: 'type_of_adjustment', message: 'Tipe penyesuaian wajib diisi' });
  }
  if (!input.reason?.trim()) errors.push({ field: 'reason', message: 'Alasan wajib diisi' });
  if (input.stock === undefined || input.stock === null) {
    errors.push({ field: 'stock', message: 'Jumlah stok wajib diisi' });
  }

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);

  const { owner_id } = await resolveOwnerId(requester, t);
  const target = resolveTarget(input);
  await assertOwnedRefs(target, input.company_id, owner_id, t);

  const doc = {
    ...target,
    type_of_adjustment: toAdjustmentType(input.type_of_adjustment),
    stock: toStock(input.stock, target),
    status_document: input.status_document ?? ('Draft' as const),
  };

  const created = await createInventory(
    {
      company_id: input.company_id,
      ...doc,
      reason: input.reason.trim(),
      notes: input.notes?.trim() || null,
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  if (doc.status_document === 'Selesai') await applyToStock(doc, requester, owner_id, t);

  // dibaca ulang supaya produk/bahan & cabang ikut lewat include
  return findInventoryById(created.id, t);
};

export const getAllInventoriesService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const { owner_id } = await resolveOwnerId(requester, t);

  // search mencakup kolom inventory (reason, notes) dan kolom tabel join:
  // nama & SKU produk, nama bahan, serta nama cabang. $tabel.kolom$ dipakai untuk
  // menunjuk kolom dari include. digabung [Op.and] supaya tidak menimpa `filter`
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    ...(keyword && {
      [Op.and]: [
        {
          [Op.or]: [
            { reason: { [Op.iLike]: '%' + keyword + '%' } },
            { notes: { [Op.iLike]: '%' + keyword + '%' } },
            { '$product.name$': { [Op.iLike]: '%' + keyword + '%' } },
            { '$product.sku$': { [Op.iLike]: '%' + keyword + '%' } },
            { '$ingredient.name$': { [Op.iLike]: '%' + keyword + '%' } },
            { '$company.company_name$': { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ],
    }),
  };

  const { rows, count } = await findAllInventories(effectiveWhere, order, page, limit, t);

  // ringkasan dihitung tanpa kondisi status_document dari filter user,
  // supaya saat memfilter satu status, angka status lain tidak jadi 0
  const { status_document: _status, ...whereWithoutStatus } = effectiveWhere as Record<
    string,
    unknown
  >;
  const summary = await countInventorySummary(whereWithoutStatus as WhereOptions, t);

  return { rows, count, ...summary };
};

export const getInventoryByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const inventory = await findInventoryById(id, t);

  if (!inventory || inventory.owner_id !== owner_id) {
    throw new NotFoundError('Data inventory tidak ditemukan');
  }

  return inventory;
};

export const updateInventoryService = async (
  id: string,
  input: UpdateInventoryInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  await getInventoryByIdService(id, requester, t);

  // dikunci lalu dibaca lagi: dua klik "Selesaikan" yang bersamaan hanya boleh mengubah stok sekali
  const inventory = await lockInventory(id, t);
  if (!inventory) throw new NotFoundError('Data inventory tidak ditemukan');

  // dokumen yang sudah difinalisasi tidak boleh diubah lagi.
  // dicek di awal, sebelum query & update apapun dijalankan
  if (inventory.status_document === 'Selesai') {
    throw new BadRequestError('Dokumen yang sudah selesai tidak dapat diubah', [
      {
        field: 'status_document',
        message: 'Dokumen dengan status Selesai tidak dapat diubah',
      },
    ]);
  }

  // status yang tidak dikenal ditolak model (isIn) hanya saat create, jadi dicek juga di sini
  if (input.status_document && !STATUS_DOCUMENTS.includes(input.status_document)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'status_document', message: `Status dokumen harus salah satu dari: ${STATUS_DOCUMENTS.join(', ')}` },
    ]);
  }

  // mengirim salah satu berarti mengganti sasaran dokumennya
  const target =
    input.product_id || input.ingredient_id
      ? resolveTarget(input)
      : { product_id: inventory.product_id, ingredient_id: inventory.ingredient_id };
  const company_id = input.company_id ?? inventory.company_id;
  await assertOwnedRefs(target, company_id, owner_id, t);

  const doc = {
    ...target,
    type_of_adjustment: toAdjustmentType(input.type_of_adjustment ?? inventory.type_of_adjustment),
    stock: toStock(input.stock ?? inventory.stock, target),
    status_document: input.status_document ?? inventory.status_document,
  };

  // field diambil eksplisit, tidak pakai ...input, supaya kolom kepemilikan
  // (user_id/owner_id) tidak bisa ikut tertimpa lewat body request
  await updateInventory(
    id,
    {
      ...doc,
      company_id,
      ...(input.reason?.trim() && { reason: input.reason.trim() }),
      ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
      updated_by: requester.email,
    },
    t
  );

  if (doc.status_document === 'Selesai') await applyToStock(doc, requester, owner_id, t);

  return findInventoryById(id, t);
};

export const deleteInventoryService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  await getInventoryByIdService(id, requester, t);

  // stoknya sudah berubah: menghapus catatannya membuat angka stok tidak bisa dijelaskan lagi
  const inventory = await lockInventory(id, t);
  if (inventory?.status_document === 'Selesai') {
    throw new BadRequestError('Dokumen yang sudah selesai tidak dapat dihapus');
  }

  await deleteInventory(id, requester.email, t);
};
