import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { signerName } from '../delivery-orders/lock';
import { uploadDocumentService } from '../documents/service';
import { sendOrderInvoice } from './delivery';
import { lockSalesOrder, updateSalesOrder } from './repository';
import { getSalesOrderService, readOwnOrder } from './service';

type File = Express.Multer.File | undefined;

/** Bukti dari penjual bahwa uang customer sudah ditransfer balik */
export const parseRefundProof = (file: File) => parseEvidence(file, 'proof', 'Bukti uang kembali', 'bukti-uang-kembali');

/** Kolom SO untuk uang yang sudah ditransfer balik ke customer */
export const saveRefund = async (id: string, proof: Express.Multer.File, requester: JwtPayload, t: Transaction) => {
  const author = { created_by: requester.email, updated_by: requester.email };
  const { file_url } = await uploadDocumentService(proof, { ...author, user_id: requester.user_id, ref_id: id, ref_type: 'FILE_SALES_ORDER' }, t);
  return { refund_proof_url: file_url, refunded_at: new Date(), refunded_by: await signerName(requester, t) };
};

/** Kelebihan transfer bukan penjualan: uangnya dikembalikan sendiri oleh usaha, dan Luma menyimpan buktinya */
export const refundExcessService = async (id: string, file: File, requester: JwtPayload) => {
  const proof = parseRefundProof(file);
  await sequelize.transaction(async (t) => {
    await readOwnOrder(id, requester, t);
    const { refund_due, refunded_at } = (await lockSalesOrder(id, t))!;
    if (!refund_due) throw new ConflictError('Tidak ada kelebihan transfer yang perlu dikembalikan');
    if (refunded_at) throw new ConflictError('Kelebihan transfernya sudah dikembalikan');
    await updateSalesOrder(id, { ...(await saveRefund(id, proof, requester, t)), updated_by: requester.email }, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};
