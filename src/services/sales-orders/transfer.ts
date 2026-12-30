import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { signerName } from '../delivery-orders/lock';
import { uploadDocumentService } from '../documents/service';
import { notifyTransferProof } from '../notifications/events';
import { startHold } from '../trade-promos/hold';
import { sendOrderInvoice } from './delivery';
import type SalesOrder from './model';
import { dueNow, isOpenBill, isTransferToCheck } from './bill';
import { recordInstalment } from './instalment';
import { lockSalesOrder, updateSalesOrder } from './repository';
import { getSalesOrderService, lockFullOrder } from './service';
import { parseReason, parseTransferAmount } from './validation';

/** Pengunggahnya tidak login, jadi hanya foto atau PDF sungguhan yang disimpan */
export const parseProof = (file: Express.Multer.File | undefined) => parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-transfer');

/** Bukti dari customer; SO-nya baru lunas sesudah supplier mencocokkannya dengan uang yang masuk */
export const saveTransferProof = (id: string, file: Express.Multer.File): Promise<void> =>
  sequelize.transaction(async (t) => {
    const order = (await lockSalesOrder(id, t))!;
    if (!isOpenBill(order)) throw new ConflictError('Pesanan ini tidak menunggu pembayaran');
    if (isTransferToCheck(order)) throw new ConflictError('Bukti transfer sebelumnya masih dicek');

    const author = { created_by: 'pelanggan', updated_by: 'pelanggan' };
    const { file_url } = await uploadDocumentService(file, { ...author, user_id: order.owner_id, ref_id: id, ref_type: 'FILE_SALES_ORDER' }, t);
    await updateSalesOrder(id, { transfer_proof_url: file_url, transfer_proof_at: new Date(), transfer_reject_reason: null, updated_by: author.updated_by }, t);
    await notifyTransferProof(order, t);
  });

const lockCheckedOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  const order = await lockFullOrder(id, requester, t);
  if (!isTransferToCheck(order)) throw new ConflictError('Tidak ada bukti transfer yang perlu dicek');
  return order;
};

/** Uangnya sudah terlihat di rekening. Yang kurang dicatat dan sisanya ditagih; SO baru lunas sesudah jumlahnya cukup */
export const acceptTransferService = async (id: string, input: { amount?: unknown } | undefined, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const order = await lockCheckedOrder(id, requester, t);
    const amount = parseTransferAmount(input?.amount, dueNow(order));
    // bukti berikutnya untuk sisanya
    await updateSalesOrder(id, { transfer_proof_url: null, transfer_proof_at: null, transfer_reject_reason: null, updated_by: requester.email }, t);
    await recordInstalment(
      order,
      { amount, at: new Date(), recorded_by: await signerName(requester, t), proof_url: order.transfer_proof_url!, user_id: requester.user_id },
      requester.email,
      t
    );
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

/** Customer dikabari lewat WhatsApp beserta alasannya, dan bisa mengirim bukti baru */
export const rejectTransferService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const transfer_reject_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { payment_term, transfers } = await lockCheckedOrder(id, requester, t);
    await updateSalesOrder(id, { transfer_reject_reason, updated_by: requester.email }, t);
    // waktunya diulang, karena menunggu dicek bukan salah customer
    if (transfers.length === 0) await startHold(id, payment_term, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};
