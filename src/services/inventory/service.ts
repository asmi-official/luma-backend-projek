import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import { createBatch, deleteInventory, findAllBatches, findBatch, findBatchProductIds, syncBatchItems, updateInventory } from './repository';
import { assertBranchAccess, branchCondition } from '../access/service';
import { resolveOwnerId } from '../products/service';
import { findProductsByIds } from '../products/repository';
import { findCompanyById } from '../company/repository';
import FlexParam, { UNIT_TYPE_PARAM } from '../flex-params/model';
import { findFlexParamsByIdsAndType } from '../flex-params/repository';
import { NotFoundError, BadRequestError } from '../../utils/app-error';
import { assertUuid, formatQuantity, parseQuantity, roundQuantity } from '../../utils/quantity';
import { BatchItemInput, CreateBatchInput, UpdateBatchInput } from './types';

type Requester = { user_id: string; role: string; email: string };

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const parseName = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw invalid('name', 'Nama barang wajib diisi');
  if (name.length > 255) throw invalid('name', 'Nama barang maksimal 255 karakter');
  return name;
};

const parseNotes = (value: unknown): string | null => (typeof value === 'string' && value.trim()) || null;

// master satuan bersifat global (owner_id null)
const findUnits = async (ids: string[], t: Transaction): Promise<Map<string, FlexParam>> => {
  const units = await findFlexParamsByIdsAndType(Array.from(new Set(ids)), UNIT_TYPE_PARAM, t);
  return new Map(units.filter((unit) => unit.owner_id === null).map((unit) => [unit.id, unit]));
};

// satuan sejenis punya satuan dasar yang sama (gram & ons → kg)
const baseUnitId = (unit: FlexParam): string => unit.header_id ?? unit.id;

// hubungkan stok masuk ke produk-produk yang memakainya (sync penuh), minimal 1 dan tidak boleh ada yang sama
const syncItems = async (
  inventory: { id: string; unit_id: string; company_id: string },
  items: BatchItemInput[] | undefined,
  owner_id: string,
  email: string,
  t: Transaction
): Promise<void> => {
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Pilih minimal 1 produk yang memakai barang ini');

  const productIds = items.map((item, i) => assertUuid(item?.product_id, `items[${i}].product_id`, 'Produk'));
  const unitIds = items.map((item, i) => assertUuid(item.unit_id, `items[${i}].unit_id`, 'Satuan'));

  // produknya dari cabang yang sama, kecuali yang sudah tersambung sebelum produk dibagi per cabang
  const products = await findProductsByIds(productIds, owner_id, t);
  const attachedIds = await findBatchProductIds(inventory.id, t);
  const allowedIds = new Set(
    products
      .filter((product) => product.company_id === inventory.company_id || attachedIds.includes(product.id))
      .map((product) => product.id)
  );
  const units = await findUnits([inventory.unit_id, ...unitIds], t);
  const stockUnit = units.get(inventory.unit_id)!;

  const rows = items.map((item, i) => {
    if (!allowedIds.has(item.product_id)) throw invalid(`items[${i}].product_id`, 'Produk tidak ditemukan');
    if (productIds.indexOf(item.product_id) !== i) {
      throw invalid(`items[${i}].product_id`, 'Produk sudah ada di daftar');
    }

    const quantity = parseQuantity(item.quantity, `items[${i}].quantity`, { positive: true });
    const unit = units.get(item.unit_id);
    if (!unit) throw invalid(`items[${i}].unit_id`, 'Satuan tidak ditemukan');
    if (baseUnitId(unit) !== baseUnitId(stockUnit)) {
      throw invalid(`items[${i}].unit_id`, `Satuan harus sejenis dengan ${stockUnit.value_param}`);
    }
    // lebih kecil dari ketelitian stok berarti tidak akan pernah mengurangi apa pun
    if (roundQuantity((quantity * Number(unit.conversion)) / Number(stockUnit.conversion)) <= 0) {
      throw invalid(`items[${i}].quantity`, 'Takaran terlalu kecil');
    }

    return {
      inventory_id: inventory.id,
      product_id: item.product_id,
      quantity,
      unit_id: item.unit_id,
      owner_id,
      created_by: email,
      updated_by: email,
    };
  });

  await syncBatchItems(inventory.id, rows, email, t);
};

// setiap belanja selalu jadi baris baru, walau namanya sama: sisa yang lama tetap dipakai lebih dulu
export const createBatchService = async (input: CreateBatchInput, requester: Requester, t: Transaction) => {
  const name = parseName(input.name);
  const company_id = assertUuid(input.company_id, 'company_id', 'Cabang');
  const unit_id = assertUuid(input.unit_id, 'unit_id', 'Satuan');
  const stock = parseQuantity(input.stock, 'stock', { positive: true });

  const { owner_id } = await resolveOwnerId(requester, t);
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
      notes: parseNotes(input.notes),
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  await syncItems({ id: created.id, unit_id, company_id }, input.items, owner_id, requester.email, t);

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
  const { owner_id } = await resolveOwnerId(requester, t);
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
  const { owner_id } = await resolveOwnerId(requester, t);
  const batch = await findBatch({ id: assertUuid(id, 'id', 'ID'), owner_id }, t);
  if (!batch) throw new NotFoundError('Stok masuk tidak ditemukan');
  await assertBranchAccess(requester, batch.company_id, t, 'Stok masuk tidak ditemukan');

  return batch;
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

  await updateInventory(
    id,
    {
      ...(input.name !== undefined && { name: parseName(input.name) }),
      ...(input.notes !== undefined && { notes: parseNotes(input.notes) }),
      stock,
      remaining_stock: roundQuantity(stock - used),
      updated_by: requester.email,
    },
    t
  );
  if (input.items !== undefined) {
    await syncItems({ id, unit_id, company_id: batch.company_id }, input.items, batch.owner_id, requester.email, t);
  }

  return findBatch({ id }, t);
};

export const deleteBatchService = async (id: string, requester: Requester, t: Transaction) => {
  await getBatchByIdService(id, requester, t);
  await syncBatchItems(id, [], requester.email, t);
  await deleteInventory(id, requester.email, t);
};
