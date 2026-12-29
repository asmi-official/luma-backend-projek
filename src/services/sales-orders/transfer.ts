import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, InternalServerError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { findCompanyById } from '../company/repository';
import { signerName } from '../delivery-orders/lock';
import { uploadDocumentService } from '../documents/service';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { notifyTransferProof } from '../notifications/events';
import { PAYMENT_METHOD_TYPE_PARAM } from '../payment-methods/service';
import { createTransaction } from '../transactions/repository';
import { sendOrderInvoice } from './delivery';
import type SalesOrder from './model';
import { isTransferToCheck, payableTotal } from './model';
import { createTransfer, lockSalesOrder, sumTransfers, updateSalesOrder } from './repository';
import { getSalesOrderService, readOwnOrder } from './service';
import { prepareOrderSale, settleSalesOrder } from './settlement';
import { parseReason, parseTransferAmount } from './validation';

const TRANSFER_VALUE_PARAM = 'TRANSFER BANK';

/** Pengunggahnya tidak login, jadi hanya foto atau PDF sungguhan yang disimpan */
export const parseProof = (file: Express.Multer.File | undefined) => parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-transfer');

/** Bukti dari customer; SO-nya baru lunas sesudah supplier mencocokkannya dengan uang yang masuk */
export const saveTransferProof = (id: string, file: Express.Multer.File): Promise<void> =>
  sequelize.transaction(async (t) => {
    const order = (await lockSalesOrder(id, t))!;
    if (order.status !== 'confirmed') throw new ConflictError('Pesanan ini tidak menunggu pembayaran');
    if (isTransferToCheck(order)) throw new ConflictError('Bukti transfer sebelumnya masih dicek');

    const author = { created_by: 'pelanggan', updated_by: 'pelanggan' };
    const { file_url } = await uploadDocumentService(file, { ...author, user_id: order.owner_id, ref_id: id, ref_type: 'FILE_SALES_ORDER' }, t);
    await updateSalesOrder(id, { transfer_proof_url: file_url, transfer_proof_at: new Date(), transfer_reject_reason: null, updated_by: author.updated_by }, t);
    await notifyTransferProof(order, t);
  });

const lockCheckedOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  const order = await readOwnOrder(id, requester, t);
  const locked = (await lockSalesOrder(id, t))!;
  if (!isTransferToCheck(locked)) throw new ConflictError('Tidak ada bukti transfer yang perlu dicek');
  return order;
};

/** Transfernya sudah cukup, jadi dicatat sebagai transaksi lunas atas nama yang mencocokkannya. Kelebihannya bukan penjualan */
const settleByTransfer = async (order: SalesOrder, requester: JwtPayload, t: Transaction): Promise<void> => {
  const [method_id] = await findFlexParamIdsByName(PAYMENT_METHOD_TYPE_PARAM, [TRANSFER_VALUE_PARAM], t);
  if (!method_id) throw new InternalServerError('Master data Transfer Bank belum ada, jalankan migration');

  const branch = await findCompanyById(order.company_id, t);
  const { data, items } = await prepareOrderSale(order, method_id, t);
  const paid_at = new Date();
  const payment_proof = {
    provider: 'TRANSFER' as const,
    transaction_id: null,
    reference_id: null,
    transaction_status: 'settlement',
    gross_amount: String(data.total),
    issuer: null,
    acquirer: null,
    settlement_time: null,
    proof_url: order.transfer_proof_url!,
    ...(branch?.bank_name && { bank: branch.bank_name, account_no: branch.bank_account_no! }),
  };
  const author = { user_id: requester.user_id, created_by: requester.email, updated_by: requester.email };
  const transaction = await createTransaction({ ...data, ...author, status: 'paid', paid_at, payment_proof, is_test: false }, items, t);
  await settleSalesOrder(transaction, paid_at, requester.email, t);
};

/** Uangnya sudah terlihat di rekening. Yang kurang dicatat dan sisanya ditagih; SO baru lunas sesudah jumlahnya cukup */
export const acceptTransferService = async (id: string, input: { amount?: unknown } | undefined, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const order = await lockCheckedOrder(id, requester, t);
    const total = payableTotal(order);
    const before = await sumTransfers(id, t);
    const amount = parseTransferAmount(input?.amount, total - before);
    await createTransfer({ sales_order_id: id, amount, proof_url: order.transfer_proof_url!, recorded_by: await signerName(requester, t), owner_id: order.owner_id }, t);
    if (before + amount >= total) return settleByTransfer(order, requester, t);
    // bukti berikutnya untuk sisanya
    await updateSalesOrder(id, { transfer_proof_url: null, transfer_proof_at: null, transfer_reject_reason: null, updated_by: requester.email }, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

/** Customer dikabari lewat WhatsApp beserta alasannya, dan bisa mengirim bukti baru */
export const rejectTransferService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const transfer_reject_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    await lockCheckedOrder(id, requester, t);
    await updateSalesOrder(id, { transfer_reject_reason, updated_by: requester.email }, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};
