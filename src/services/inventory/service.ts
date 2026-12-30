import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import { createBatch, deleteInventory, findAllBatches, findBatch, findBatchProductIds, syncBatchItems, updateInventory } from './repository';
import { assertBranchAccess, branchCondition, resolveOwnerId } from '../access/service';
import { findProductsByIds } from '../products/repository';
import { findRunningProductionNo } from '../productions/repository';
import { findCompanyById } from '../company/repository';
import { syncProductCosts } from '../products/costing';
import FlexParam, { UNIT_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamsByIdsAndType } from '../flex-params/repository';
import { ConflictError, NotFoundError, invalid } from '../../utils/app-error';
import { assertUuid, formatQuantity, isUuid, parseQuantity, roundQuantity } from '../../utils/quantity';
import type Inventory from './model';
import { BatchItemInput, CreateBatchInput, UpdateBatchInput } from './types';

type Requester = { user_id: string; role: string; email: string };

const parseName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw invalid('name', 'Nama barang wajib diisi');
  if (name.length > 255) throw invalid('name', 'Nama barang maksimal 255 karakter');
  return name;
};

const MAX_TOTAL_COST = 1e12;

/** Harga per 1 satuan stok dari total di notanya. Boleh 0 untuk barang gratis, dan kosong kalau belum tahu */
const parseUnitCost = (total_cost: unknown, stock: number): number | null => {
  if (total_cost === null || total_cost === undefined || total_cost === '') return null;
  const total = Number(total_cost);
  if (!Number.isInteger(total) || total < 0 || total >= MAX_TOTAL_COST) throw invalid('total_cost', 'Total belanja harus dalam rupiah, minimal 0');
  return roundQuantity(total / stock);
};

const parseNotes = (value: unknown): string | null => (typeof value === 'string' && value.trim()) || null;

// master satuan bersifat global (owner_id null)
export const findUnits = async (ids: string[], t: Transaction): Promise<Map<string, FlexParam>> => {
  const units = await findFlexParamsByIdsAndType(Array.from(new Set(ids)), UNIT_TYPE_PARAM, t);
  return new Map(units.filter((unit) => unit.owner_id === null).map((unit) => [unit.id, unit]));
};

// satuan sejenis punya satuan dasar yang sama (gram & ons → kg)
const baseUnitId = (unit: FlexParam): string => unit.header_id ?? unit.id;

type UsageContext = { stockUnit: FlexParam; units: Map<string, FlexParam>; allowedIds: Set<string> };

/** Produk yang memakai satu bahan dan takarannya: minimal 1, tidak ada yang sama, dan satuannya sejenis dengan stoknya */
export const parseUsage = (items: BatchItemInput[] | undefined, { stockUnit, units, allowedIds }: UsageContext, path = 'items') => {
  if (!Array.isArray(items) || items.length === 0) throw invalid(path, 'Pilih minimal 1 produk yang memakai barang ini');
  const used = new Set<string>();

  return items.map((item, i) => {
    const product_id = assertUuid(item?.product_id, `${path}[${i}].product_id`, 'Produk');
    const unit_id = assertUuid(item.unit_id, `${path}[${i}].unit_id`, 'Satuan');
    if (!allowedIds.has(product_id)) throw invalid(`${path}[${i}].product_id`, 'Produk tidak ditemukan');
    if (used.has(product_id)) throw invalid(`${path}[${i}].product_id`, 'Produk sudah ada di daftar');
    used.add(product_id);

    const quantity = parseQuantity(item.quantity, `${path}[${i}].quantity`, { positive: true });
    const unit = units.get(unit_id);
    if (!unit) throw invalid(`${path}[${i}].unit_id`, 'Satuan tidak ditemukan');
    if (baseUnitId(unit) !== baseUnitId(stockUnit)) {
      throw invalid(`${path}[${i}].unit_id`, `Satuan harus sejenis dengan ${stockUnit.value_param}`);
    }
    // lebih kecil dari ketelitian stok berarti tidak akan pernah mengurangi apa pun
    if (roundQuantity((quantity * Number(unit.conversion)) / Number(stockUnit.conversion)) <= 0) {
      throw invalid(`${path}[${i}].quantity`, 'Takaran terlalu kecil');
    }
    return { product_id, quantity, unit_id };
  });
};

/** Id yang bentuknya salah dilewati, karena ditolak dengan pesan per baris di parseUsage */
export const collectUsageIds = (items: BatchItemInput[] | undefined, key: 'product_id' | 'unit_id'): string[] =>
  Array.isArray(items) ? items.map((item) => item?.[key]).filter(isUuid) : [];

// hubungkan stok masuk ke produk-produk yang memakainya (sync penuh)
const syncItems = async (
  inventory: { id: string; unit_id: string; company_id: string },
  items: BatchItemInput[] | undefined,
  owner_id: string,
  email: string,
  t: Transaction
): Promise<void> => {
  // produknya dari cabang yang sama, kecuali yang sudah tersambung sebelum produk dibagi per cabang
  const products = await findProductsByIds(collectUsageIds(items, 'product_id'), owner_id, t);
  const attachedIds = await findBatchProductIds(inventory.id, t);
  const allowedIds = new Set(
    products
      .filter((product) => product.company_id === inventory.company_id || attachedIds.includes(product.id))
      .map((product) => product.id)
  );
  const units = await findUnits([inventory.unit_id, ...collectUsageIds(items, 'unit_id')], t);
  const usage = parseUsage(items, { stockUnit: units.get(inventory.unit_id)!, units, allowedIds });

  const rows = usage.map((item) => ({ ...item, inventory_id: inventory.id, owner_id, created_by: email, updated_by: email }));
  await syncBatchItems(inventory.id, rows, email, t);
};

// setiap belanja selalu jadi baris baru, walau namanya sama: sisa yang lama tetap dipakai lebih dulu
export const createBatchService = async (input: CreateBatchInput, requester: Requester, t: Transaction) => {
  const name = parseName(input.name);
  const company_id = assertUuid(input.company_id, 'company_id', 'Cabang');
  const unit_id = assertUuid(input.unit_id, 'unit_id', 'Satuan');
  const stock = parseQuantity(input.stock, 'stock', { positive: true });

  const owner_id = await resolveOwnerId(requester, t);
  const company = await findCompanyById(company_id, t);
  if (!company || company.owner_id !== owner_id) throw new NotFoundError('Cabang tidak ditemukan');
  await assertBranchAccess(requester, company_id, t);
  if (!(await findUnits([unit_id], t)).has(unit_id)) throw invalid('unit_id', 'Satuan tidak ditemukan');

  const created = await createBatch(
    {
      company_id,
      name,
      unit_id,
      stock,
      remaining_stock: stock,
      unit_cost: parseUnitCost(input.total_cost, stock),
      notes: parseNotes(input.notes),
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  await syncItems({ id: created.id, unit_id, company_id }, input.items, owner_id, requester.email, t);
  await syncProductCosts(await findBatchProductIds(created.id, t), t);

  return findBatch({ id: created.id }, t);
};

export const getAllBatchesService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const branches = await branchCondition(requester, 'company_id', t);
  const keyword = search?.trim();

  return findAllBatches(
    { ...where, owner_id, [Op.and]: [branches, ...(keyword ? [{ name: { [Op.iLike]: `%${keyword}%` } }] : [])] },
    order,
    page,
    limit,
    t
  );
};

export const getBatchByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const batch = await findBatch({ id: assertUuid(id, 'id', 'ID'), owner_id }, t);
  if (!batch) throw new NotFoundError('Stok masuk tidak ditemukan');
  await assertBranchAccess(requester, batch.company_id, t, 'Stok masuk tidak ditemukan');

  return batch;
};

/** Barang dari PO dicatat di Terima Barang, jadi jumlahnya harus tetap sama dengan yang tertulis di sana */
const assertNotFromOrder = (batch: Inventory, action: string): void => {
  const po_no = batch.get('po_no') as string | null;
  if (po_no) throw new ConflictError(`Stok masuk ini berasal dari ${po_no}, jadi ${action}`);
};

export const updateBatchService = async (id: string, input: UpdateBatchInput, requester: Requester, t: Transaction) => {
  const batch = await getBatchByIdService(id, requester, t);
  const unit_id = batch.unit_id;

  // angka stok dan takarannya memakai satuan ini
  if (input.unit_id !== undefined && input.unit_id !== unit_id) {
    throw invalid('unit_id', 'Satuan tidak dapat diubah setelah dibuat');
  }

  const stock = input.stock === undefined ? batch.stock : parseQuantity(input.stock, 'stock', { positive: true });
  // yang sudah terpakai tidak berubah, jadi sisanya ikut bergeser sebesar koreksinya
  const used = roundQuantity(batch.stock - batch.remaining_stock);
  if (stock < used) throw invalid('stock', `Jumlah tidak boleh kurang dari yang sudah terpakai (${formatQuantity(used)})`);

  const name = input.name === undefined ? batch.name : parseName(input.name);
  if (stock !== batch.stock || name !== batch.name) assertNotFromOrder(batch, 'nama dan jumlahnya tidak bisa diubah');

  const unit_cost = input.total_cost === undefined ? batch.unit_cost : parseUnitCost(input.total_cost, stock);
  if (unit_cost !== batch.unit_cost) assertNotFromOrder(batch, 'harganya mengikuti PO');
  // yang dilepas dari bahan ini ikut dihitung ulang
  const attached = await findBatchProductIds(id, t);

  await updateInventory(
    id,
    {
      name,
      ...(input.notes !== undefined && { notes: parseNotes(input.notes) }),
      stock,
      remaining_stock: roundQuantity(stock - used),
      unit_cost,
      updated_by: requester.email,
    },
    t
  );
  if (input.items !== undefined) {
    await syncItems({ id, unit_id, company_id: batch.company_id }, input.items, batch.owner_id, requester.email, t);
  }
  await syncProductCosts([...attached, ...(await findBatchProductIds(id, t))], t);

  return findBatch({ id }, t);
};

export const deleteBatchService = async (id: string, requester: Requester, t: Transaction) => {
  assertNotFromOrder(await getBatchByIdService(id, requester, t), 'tidak bisa dihapus. Kalau barangnya dikembalikan, catat di menu Return');
  // produksi yang dibatalkan mengembalikan bahannya ke stok masuk ini
  const production_no = await findRunningProductionNo(id, t);
  if (production_no) throw new ConflictError(`Bahan ini sedang dipakai ${production_no}. Selesaikan atau batalkan produksinya dulu`);
  const attached = await findBatchProductIds(id, t);
  await syncBatchItems(id, [], requester.email, t);
  await deleteInventory(id, requester.email, t);
  await syncProductCosts(attached, t);
};
