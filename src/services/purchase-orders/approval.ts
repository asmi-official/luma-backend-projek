import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { bonusReportFileName, renderBonusReport, toBonusReport } from '../bonus-shares/report';
import { notifySupplierAnswer } from '../notifications/events';
import { requireText } from '../sales-orders/validation';
import { termSchedule } from './bill';
import type PurchaseOrder from './model';
import { noteFileName, renderPurchaseOrder } from './note';
import { findPurchaseOrder, lockPurchaseOrder, updatePurchaseOrder } from './repository';
import { sendPurchaseOrder } from './whatsapp';

const ANSWERS_PER_MINUTE = 5;
/** Pengganti email di updated_by: supplier tidak punya akun */
const SUPPLIER = 'supplier';

const readOrder = async (id: string, t?: Transaction): Promise<PurchaseOrder> => {
  const order = isUuid(id) ? await findPurchaseOrder({ id }, t) : null;
  if (!order) throw new NotFoundError('Purchase Order tidak ditemukan');
  return order;
};

/** Yang perlu dicek supplier sebelum menjawab. Siapa pun yang punya link-nya bisa membukanya, jadi catatan pembayaran tidak ikut */
export const getSupplierOrderService = async (id: string) => {
  const order = await readOrder(id);
  const { po_no, status, created_at, needed_date, delivery_address, note, total, discount_amount, approved_at, approved_by, change_requested_at, change_request, received_at, cancelled_at, cancel_reason } = order;
  return {
    id: order.id,
    po_no,
    status,
    created_at,
    needed_date,
    delivery_address,
    note,
    total,
    discount_amount,
    approved_at,
    approved_by,
    change_requested_at,
    change_request,
    received_at,
    cancelled_at,
    cancel_reason,
    payment_term: order.payment_term,
    schedule: termSchedule(order),
    branch: { name: order.company.company_name },
    supplier: { name: order.supplier_name, contact: order.supplier_contact },
    bank: { name: order.bank_name, account_no: order.bank_account_no, account_name: order.bank_account_name },
    items: order.items.map(({ id: item_id, name, unit, pack_unit, pack_size, quantity, price, is_bonus }) => ({ id: item_id, name, unit, pack_unit, pack_size, quantity, price, is_bonus })),
    bonus_report: toBonusReport(order),
  };
};

export const getSupplierBonusReportService = async (id: string) => {
  const order = await readOrder(id);
  return { name: bonusReportFileName(order), content: await renderBonusReport(order) };
};

export const getSupplierOrderFileService = async (id: string) => {
  const order = await readOrder(id);
  if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
  return { name: noteFileName(order), content: await renderPurchaseOrder(order) };
};

/** Dikunci supaya jawaban supplier tidak menimpa PO yang baru saja dibatalkan pembeli */
const lockForAnswer = async (id: string, t: Transaction): Promise<PurchaseOrder> => {
  await lockPurchaseOrder(id, t);
  const order = await readOrder(id, t);
  if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
  if (order.approved_at) throw new ConflictError('PO ini sudah disetujui');
  if (order.status === 'received') throw new ConflictError('Barang PO ini sudah selesai diterima');
  return order;
};

const assertNotTooOften = (id: string): void => {
  const wait = hitRateLimit(`supplier-order:${id}`, ANSWERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
};

/** PO menjadi resmi, lalu dokumen resminya dikirim ke supplier */
export const approveSupplierOrderService = async (id: string, input: { name?: unknown } | undefined) => {
  const approved_by = requireText(input?.name, 'name', 'Nama', 100);
  assertNotTooOften((await readOrder(id)).id);
  await sequelize.transaction(async (t) => {
    const order = await lockForAnswer(id, t);
    await updatePurchaseOrder(id, { approved_at: new Date(), approved_by, updated_by: SUPPLIER }, t);
    await notifySupplierAnswer(order, null, t);
  });
  await sendPurchaseOrder(id);
  return getSupplierOrderService(id);
};

/** PO yang terbit terkunci, jadi pembeli yang setuju membatalkannya lalu membuat yang baru */
export const requestChangeService = async (id: string, input: { name?: unknown; change?: unknown } | undefined) => {
  const change_requested_by = requireText(input?.name, 'name', 'Nama', 100);
  const change_request = requireText(input?.change, 'change', 'Yang perlu diubah', 500);
  assertNotTooOften((await readOrder(id)).id);
  await sequelize.transaction(async (t) => {
    const order = await lockForAnswer(id, t);
    await updatePurchaseOrder(id, { change_requested_at: new Date(), change_requested_by, change_request, updated_by: SUPPLIER }, t);
    await notifySupplierAnswer(order, change_request, t);
  });
  return getSupplierOrderService(id);
};
