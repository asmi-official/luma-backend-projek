import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { signerName } from '../delivery-orders/lock';
import { issueDelivery } from '../delivery-orders/service';
import type { CreateDeliveryOrderInput } from '../delivery-orders/types';
import { parseShipping } from '../delivery-orders/validation';
import { sendDeliveryNote } from '../delivery-orders/whatsapp';
import { settleUnfulfilled } from '../sales-orders/settlement';
import { parseReason } from '../sales-orders/validation';
import { findPaidOrderPayment } from '../transactions/repository';
import { lockReturn, readReturnView, saveReturnFile } from './lock';
import { saveRefundShares, updateReturnOrder } from './repository';
import { getReturnOrderService } from './service';
import { splitRefund } from './validation';
import { sendReturnDocument } from './whatsapp';

/** Barang pengganti dikirim dengan DO tanpa tagihan; return-nya selesai saat DO itu diterima customer */
export const sendReplacementService = async (id: string, input: CreateDeliveryOrderInput | undefined, requester: JwtPayload) => {
  const shipping = parseShipping(input);
  const { delivery_id, result } = await sequelize.transaction(async (t) => {
    const { locked, current, activeDelivery } = await lockReturn(id, requester, t, 'open');
    if (current.resolution !== 'replacement') throw new ConflictError('Return ini diselesaikan dengan uang kembali');
    if (activeDelivery) throw new ConflictError(`Barang penggantinya sudah dikirim dengan ${activeDelivery.do_no}`);
    const quantities = new Map(current.items.map(({ sales_order_item_id, quantity }) => [sales_order_item_id!, quantity]));
    const delivery_id = await issueDelivery({ order: locked.order, quantities, shipping, return_order_id: current.id }, requester, t);
    return { delivery_id, result: await readReturnView(id, requester, t) };
  });
  if (shipping.courier) await sendDeliveryNote(delivery_id);
  return { delivery_id, return_order: result };
};

/** Uangnya ditransfer sendiri oleh usaha sebanyak yang disetujui; Luma menyimpan buktinya, lalu penjualan di laporan berkurang */
export const refundReturnService = async (id: string, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const proof = parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-transfer');
  await sequelize.transaction(async (t) => {
    const { locked, current } = await lockReturn(id, requester, t, 'open');
    if (current.resolution !== 'refund') throw new ConflictError('Return ini diselesaikan dengan barang pengganti');
    const lines = current.items.map(({ id: item_id, quantity, sales_order_item: { price } }) => ({ id: item_id, quantity, price: Number(price) }));
    await saveRefundShares(splitRefund(lines, Number(current.refund_amount)), t);
    const [finished_at, finished_by] = [new Date(), await signerName(requester, t)];
    await updateReturnOrder(
      id,
      {
        status: 'done',
        refund_proof_url: await saveReturnFile(proof, id, requester, t),
        is_test: (await findPaidOrderPayment(current.sales_order_id!, t))?.is_test ?? false,
        finished_at,
        finished_by,
        updated_by: requester.email,
      },
      t
    );
    if (current.kind === 'unfulfilled') await settleUnfulfilled(locked, { id, reason: current.reason, at: finished_at, finished_by }, requester, t);
  });
  await sendReturnDocument(id);
  return getReturnOrderService(id, requester);
};

export const cancelReturnOrderService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { activeDelivery } = await lockReturn(id, requester, t, 'proposed', 'revising', 'open');
    if (activeDelivery) throw new ConflictError(`Batalkan DO penggantinya dulu: ${activeDelivery.do_no}`);
    await updateReturnOrder(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
  });
  await sendReturnDocument(id);
  return getReturnOrderService(id, requester);
};
