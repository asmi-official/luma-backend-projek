import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createInventory,
  findAllInventories,
  findInventoryById,
  countInventorySummary,
  updateInventory,
  deleteInventory,
} from './repository';
import { assertBranchAccess, branchCondition } from '../access/service';
import { resolveOwnerId } from '../products/service';
import { findProductById } from '../products/repository';
import { findCompanyById } from '../company/repository';
import { NotFoundError, BadRequestError } from '../../utils/app-error';
import { CreateInventoryInput, UpdateInventoryInput } from './types';

// jumlah stok dikirim bisa berupa string (form-data) — dinormalkan & dijaga minimal 0
const toStock = (value: unknown, field: string): number => {
  const num = Number(value);

  if (!Number.isInteger(num)) {
    throw new BadRequestError('Validasi gagal', [
      { field, message: 'Jumlah stok harus berupa angka bulat' },
    ]);
  }

  if (num < 0) {
    throw new BadRequestError('Validasi gagal', [
      { field, message: 'Jumlah stok tidak boleh negatif' },
    ]);
  }

  return num;
};

// produk & cabang wajib milik owner yang sama.
// milik owner lain diperlakukan seperti tidak ada, supaya id orang lain tidak bisa ditebak
const assertOwnedRefs = async (
  product_id: string,
  company_id: string,
  owner_id: string,
  requester: { user_id: string; role: string },
  t: Transaction
): Promise<void> => {
  const product = await findProductById(product_id, t);
  if (!product || product.owner_id !== owner_id) {
    throw new NotFoundError('Produk tidak ditemukan');
  }

  const company = await findCompanyById(company_id, t);
  if (!company || company.owner_id !== owner_id) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
  await assertBranchAccess(requester, company_id, t);
};

export const createInventoryService = async (
  input: CreateInventoryInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const errors: { field: string; message: string }[] = [];
  if (!input.product_id) errors.push({ field: 'product_id', message: 'Produk wajib diisi' });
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
  await assertOwnedRefs(input.product_id, input.company_id, owner_id, requester, t);

  const created = await createInventory(
    {
      company_id: input.company_id,
      product_id: input.product_id,
      type_of_adjustment: input.type_of_adjustment.trim(),
      stock: toStock(input.stock, 'stock'),
      reason: input.reason.trim(),
      notes: input.notes?.trim() || null,
      status_document: input.status_document ?? 'Draft',
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  // dibaca ulang supaya produk & cabang ikut lewat include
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
  // nama & SKU produk, serta nama cabang. $tabel.kolom$ dipakai untuk
  // menunjuk kolom dari include. digabung [Op.and] supaya tidak menimpa `filter`
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    // stok masuk punya daftarnya sendiri (batch-service)
    [Op.and]: [
      { product_id: { [Op.ne]: null } },
      await branchCondition(requester, 'company_id', t),
      ...(keyword ? [
        {
          [Op.or]: [
            { reason: { [Op.iLike]: '%' + keyword + '%' } },
            { notes: { [Op.iLike]: '%' + keyword + '%' } },
            { '$product.name$': { [Op.iLike]: '%' + keyword + '%' } },
            { '$product.sku$': { [Op.iLike]: '%' + keyword + '%' } },
            { '$company.company_name$': { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ] : []),
    ],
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

  if (!inventory || inventory.owner_id !== owner_id || !inventory.product_id) {
    throw new NotFoundError('Data inventory tidak ditemukan');
  }
  await assertBranchAccess(requester, inventory.company_id, t, 'Data inventory tidak ditemukan');

  return inventory;
};

export const updateInventoryService = async (
  id: string,
  input: UpdateInventoryInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const inventory = await getInventoryByIdService(id, requester, t);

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

  const effectiveProductId = input.product_id ?? inventory.product_id!;
  const effectiveCompanyId = input.company_id ?? inventory.company_id;

  if (input.product_id || input.company_id) {
    await assertOwnedRefs(effectiveProductId, effectiveCompanyId, owner_id, requester, t);
  }

  // field diambil eksplisit, tidak pakai ...input, supaya kolom kepemilikan
  // (user_id/owner_id) tidak bisa ikut tertimpa lewat body request
  await updateInventory(
    id,
    {
      product_id: effectiveProductId,
      company_id: effectiveCompanyId,
      ...(input.type_of_adjustment?.trim() && {
        type_of_adjustment: input.type_of_adjustment.trim(),
      }),
      ...(input.stock !== undefined && { stock: toStock(input.stock, 'stock') }),
      ...(input.reason?.trim() && { reason: input.reason.trim() }),
      ...(input.notes !== undefined && { notes: input.notes?.trim() || null }),
      ...(input.status_document && { status_document: input.status_document }),
      updated_by: requester.email,
    },
    t
  );

  return findInventoryById(id, t);
};

export const deleteInventoryService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  await getInventoryByIdService(id, requester, t);

  await deleteInventory(id, requester.email, t);
};
