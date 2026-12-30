import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import {
  createPurchase,
  findAllPurchases,
  findPurchaseById,
  countPurchaseSummary,
  updatePurchase,
  deletePurchase,
} from './repository';
import {
  bulkCreatePurchaseItems,
  deleteItemsByPurchaseId,
} from '../purchase-items/repository';
import { assertBranchAccess, branchCondition, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { generateSerialNumber } from '../naming-series/service';
import { findCompanyById } from '../company/repository';
import { hasActiveClaim } from '../debit-notes/repository';
import { findProductsByIds } from '../products/repository';
import { assertOwnDocuments, deleteDocumentService, saveAttachment } from '../documents/service';
import { NotFoundError, BadRequestError, ConflictError } from '../../utils/app-error';
import type { PurchaseItemCreationAttributes } from '../purchase-items/model';
import { CreatePurchaseInput, UpdatePurchaseInput, PurchaseItemInput } from './types';

// angka dari form bisa berupa string, dinormalkan & dijaga tidak negatif.
// disimpan sebagai string karena kolomnya DECIMAL — supaya presisi uang tidak hilang
const toAmount = (value: unknown, field: string): string => {
  const num = Number(value);

  if (!Number.isFinite(num)) {
    throw new BadRequestError('Validasi gagal', [
      { field, message: 'Nilai harus berupa angka' },
    ]);
  }

  if (num < 0) {
    throw new BadRequestError('Validasi gagal', [
      { field, message: 'Nilai tidak boleh negatif' },
    ]);
  }

  return num.toFixed(2);
};

// cabang wajib milik owner yang sama.
// milik owner lain diperlakukan seperti tidak ada, supaya id orang lain tidak bisa ditebak
const assertOwnedCompany = async (
  company_id: string,
  owner_id: string,
  requester: { user_id: string; role: string },
  t: Transaction
): Promise<void> => {
  const company = await findCompanyById(company_id, t);

  if (!company || company.owner_id !== owner_id) {
    throw new NotFoundError('Cabang tidak ditemukan');
  }
  await assertBranchAccess(requester, company_id, t);
};

// item boleh menunjuk produk terdaftar (product_id) atau berupa barang bebas.
// kalau menunjuk produk, produknya wajib dari cabang yang sama
const assertOwnedProducts = async (
  items: PurchaseItemInput[],
  owner_id: string,
  company_id: string,
  t: Transaction
): Promise<void> => {
  const productIds = Array.from(
    new Set(items.map((item) => item.product_id).filter((id): id is string => !!id))
  );

  if (productIds.length === 0) return;

  const products = await findProductsByIds(productIds, owner_id, t);
  const foundIds = new Set(products.filter((product) => product.company_id === company_id).map((product) => product.id));

  const missingIds = productIds.filter((id) => !foundIds.has(id));
  if (missingIds.length > 0) {
    throw new NotFoundError(`Produk tidak ditemukan: ${missingIds.join(', ')}`);
  }
};

// ubah input jadi baris purchase_items + hitung subtotal & total dokumen.
// subtotal & total_amount dihitung server, tidak dipercaya dari client
const buildItems = (
  items: PurchaseItemInput[],
  context: {
    purchase_id: string;
    company_id: string;
    user_id: string;
    owner_id: string;
    email: string;
  }
): { rows: PurchaseItemCreationAttributes[]; total_amount: string } => {
  let total = 0;

  const rows = items.map((item, index) => {
    if (!item.item_name?.trim()) {
      throw new BadRequestError('Validasi gagal', [
        { field: `items[${index}].item_name`, message: 'Nama barang wajib diisi' },
      ]);
    }

    if (!item.unit?.trim()) {
      throw new BadRequestError('Validasi gagal', [
        { field: `items[${index}].unit`, message: 'Satuan wajib diisi' },
      ]);
    }

    const quantity = toAmount(item.quantity ?? 0, `items[${index}].quantity`);
    const unit_price = toAmount(item.unit_price ?? 0, `items[${index}].unit_price`);
    const subtotal = Number(quantity) * Number(unit_price);

    total += subtotal;

    return {
      purchase_id: context.purchase_id,
      item_name: item.item_name.trim(),
      product_id: item.product_id || null,
      quantity,
      unit: item.unit.trim(),
      unit_price,
      subtotal: subtotal.toFixed(2),
      company_id: context.company_id,
      user_id: context.user_id,
      owner_id: context.owner_id,
      created_by: context.email,
      updated_by: context.email,
    } as PurchaseItemCreationAttributes;
  });

  return { rows, total_amount: total.toFixed(2) };
};

export const createPurchaseService = async (
  input: CreatePurchaseInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
  { file, delivery_order_id }: { file?: Express.Multer.File; delivery_order_id?: string } = {}
) => {
  const errors: { field: string; message: string }[] = [];
  if (!input.purchase_date) errors.push({ field: 'purchase_date', message: 'Tanggal belanja wajib diisi' });
  if (!input.company_id) errors.push({ field: 'company_id', message: 'Cabang wajib diisi' });
  if (!Array.isArray(input.items) || input.items.length === 0) {
    errors.push({ field: 'items', message: 'Barang yang dibeli wajib diisi minimal 1' });
  }

  if (errors.length > 0) throw new BadRequestError('Validasi gagal', errors);

  const owner_id = await resolveOwnerId(requester, t);
  const company_code = await resolveCompanyCode(requester, t);
  await assertOwnedCompany(input.company_id, owner_id, requester, t);
  await assertOwnedProducts(input.items, owner_id, input.company_id, t);

  const id = crypto.randomUUID();
  const currentYear = new Date().getFullYear();
  const purchase_number = await generateSerialNumber(
    'PURCHASE',
    owner_id,
    'PBL',
    currentYear,
    company_code,
    t
  );

  // bukti belanja (foto struk / invoice PDF), opsional.
  // kalau file diupload, id & url-nya dari documents service — bukan dari body
  if (!file && input.attachment_id) await assertOwnDocuments([input.attachment_id], requester, t);
  const attachment = await saveAttachment(
    file,
    // file baru selalu jadi dokumen baru, tidak menimpa dokumen yang id-nya dikirim client
    file ? { id: null, url: null } : { id: input.attachment_id || null, url: input.attachment_url || null },
    { ref_id: id, ref_type: 'FILE_PURCHASE', user_id: requester.user_id, email: requester.email },
    t
  );

  const { rows, total_amount } = buildItems(input.items, {
    purchase_id: id,
    company_id: input.company_id,
    user_id: requester.user_id,
    owner_id,
    email: requester.email,
  });

  await createPurchase(
    {
      id,
      purchase_number,
      purchase_date: input.purchase_date,
      company_id: input.company_id,
      supplier_name: input.supplier_name?.trim() || null,
      note: input.note?.trim() || null,
      total_amount,
      status: input.status ?? 'Draft',
      attachment_id: attachment.id,
      attachment_url: attachment.url,
      delivery_order_id,
      user_id: requester.user_id,
      owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  await bulkCreatePurchaseItems(rows, t);

  // dibaca ulang supaya rincian & cabang ikut lewat include
  return findPurchaseById(id, t);
};

export const getAllPurchasesService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string
) => {
  const owner_id = await resolveOwnerId(requester, t);

  // search mencakup kolom dokumen: nomor, supplier, dan catatan.
  // kolom tabel join tidak ikut karena `items` memakai separate: true —
  // subquery-nya membuat kolom join tidak terjangkau dari query utama
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    owner_id,
    [Op.and]: [
      await branchCondition(requester, 'company_id', t),
      ...(keyword ? [
        {
          [Op.or]: [
            { purchase_number: { [Op.iLike]: '%' + keyword + '%' } },
            { supplier_name: { [Op.iLike]: '%' + keyword + '%' } },
            { note: { [Op.iLike]: '%' + keyword + '%' } },
          ],
        },
      ] : []),
    ],
  };

  const { rows, count } = await findAllPurchases(effectiveWhere, order, page, limit, t);

  // ringkasan dihitung tanpa kondisi status dari filter user,
  // supaya saat memfilter satu status, angka status lain tidak jadi 0
  const { status: _status, ...whereWithoutStatus } = effectiveWhere as Record<string, unknown>;
  const summary = await countPurchaseSummary(whereWithoutStatus as WhereOptions, t);

  return { rows, count, ...summary };
};

export const getPurchaseByIdService = async (
  id: string,
  requester: { user_id: string; role: string },
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const purchase = await findPurchaseById(id, t);

  if (!purchase || purchase.owner_id !== owner_id) {
    throw new NotFoundError('Pembelian tidak ditemukan');
  }
  await assertBranchAccess(requester, purchase.company_id, t, 'Pembelian tidak ditemukan');

  return purchase;
};

// sync penuh: baris lama dibuang, ditulis ulang dari input. mengembalikan total barunya
const replaceItems = async (
  items: PurchaseItemInput[],
  purchase: { purchase_id: string; company_id: string; owner_id: string },
  requester: { user_id: string; email: string },
  t: Transaction
): Promise<string> => {
  await assertOwnedProducts(items, purchase.owner_id, purchase.company_id, t);
  const { rows, total_amount } = buildItems(items, { ...purchase, user_id: requester.user_id, email: requester.email });
  await deleteItemsByPurchaseId(purchase.purchase_id, t);
  await bulkCreatePurchaseItems(rows, t);
  return total_amount;
};

export const updatePurchaseService = async (
  id: string,
  input: UpdatePurchaseInput,
  requester: { user_id: string; role: string; email: string },
  t: Transaction,
  file?: Express.Multer.File
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const purchase = await getPurchaseByIdService(id, requester, t);

  // hanya dokumen Draft yang boleh diubah.
  // Selesai sudah difinalisasi, Void sudah dibatalkan — keduanya terkunci
  if (purchase.status !== 'Draft') {
    throw new BadRequestError(`Pembelian dengan status ${purchase.status} tidak dapat diubah`, [
      {
        field: 'status',
        message: 'Hanya pembelian berstatus Draft yang dapat diubah',
      },
    ]);
  }

  if (input.items !== undefined && (!Array.isArray(input.items) || input.items.length === 0)) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'items', message: 'Barang yang dibeli wajib diisi minimal 1' },
    ]);
  }

  const effectiveCompanyId = input.company_id ?? purchase.company_id;

  if (input.company_id) {
    await assertOwnedCompany(input.company_id, owner_id, requester, t);
  }

  // tanpa rincian baru, rincian dan totalnya tetap
  const total_amount = input.items
    ? await replaceItems(input.items, { purchase_id: id, company_id: effectiveCompanyId, owner_id }, requester, t)
    : purchase.total_amount;

  const attachment = await saveAttachment(
    file,
    { id: purchase.attachment_id, url: purchase.attachment_url },
    { ref_id: id, ref_type: 'FILE_PURCHASE', user_id: requester.user_id, email: requester.email },
    t
  );

  // field diambil eksplisit, tidak pakai ...input, supaya kolom kepemilikan
  // (user_id/owner_id) dan purchase_number tidak bisa ikut tertimpa lewat body
  await updatePurchase(
    id,
    {
      company_id: effectiveCompanyId,
      total_amount,
      ...(input.purchase_date && { purchase_date: input.purchase_date }),
      ...(input.supplier_name !== undefined && {
        supplier_name: input.supplier_name?.trim() || null,
      }),
      ...(input.note !== undefined && { note: input.note?.trim() || null }),
      ...(input.status && { status: input.status }),
      attachment_id: attachment.id,
      attachment_url: attachment.url,
      updated_by: requester.email,
    },
    t
  );

  return findPurchaseById(id, t);
};

export const deletePurchaseService = async (
  id: string,
  requester: { user_id: string; role: string; email: string },
  t: Transaction
) => {
  const purchase = await getPurchaseByIdService(id, requester, t);
  if (purchase.purchase_order_id) throw new ConflictError('Pengeluaran ini tercatat dari Purchase Order, jadi tidak bisa dihapus');
  if (purchase.debit_note_id) throw new ConflictError('Uang ini tercatat dari Debit Note, jadi tidak bisa dihapus');
  if (purchase.delivery_order_id) throw new ConflictError('Pengeluaran ini ongkir dari Delivery Order, jadi tidak bisa dihapus');

  if (await hasActiveClaim(id, t)) throw new ConflictError('Pengeluaran ini sudah ditagih ke supplier lewat Debit Note, jadi tidak bisa dihapus');

  // bukti belanja ikut dihapus supaya filenya tidak tertinggal di disk
  if (purchase.attachment_id) {
    await deleteDocumentService(purchase.attachment_id, requester.email, t);
  }

  // rincian ikut dibuang supaya tidak tertinggal tanpa induk
  await deleteItemsByPurchaseId(id, t);
  await deletePurchase(id, requester.email, t);
};
