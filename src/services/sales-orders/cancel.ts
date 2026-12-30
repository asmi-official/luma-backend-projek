import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { depositOf } from '../payment-terms/terms';
import { closeOrderPayments } from '../transactions/service';
import { isTransferToCheck, transferredAmount } from './bill';
import type SalesOrder from './model';
import type { CancelledSide } from './model';
import { parseRefundProof, saveRefund } from './refund';
import { updateSalesOrder } from './repository';
import { describeStatus, getSalesOrderService, lockFullOrder } from './service';
import { parseReason } from './validation';

type CancelInput = { reason?: unknown; cancelled_by?: unknown } | undefined;

const parseSide = (value: unknown): CancelledSide => {
  if (value !== 'customer' && value !== 'seller') throw invalid('cancelled_by', 'Pilih siapa yang membatalkan');
  return value;
};

/** DP hanya hangus kalau customer yang batal dan syarat itu tertulis di invoice yang ia setujui */
const forfeitedOf = (order: SalesOrder, side: CancelledSide): number =>
  side === 'customer' && !order.deposit_refundable ? Math.min(transferredAmount(order), depositOf(order)) : 0;

/** Yang sudah lunas atau sudah ada barangnya yang keluar dibatalkan lewat Return, supaya barang dan persetujuan customer ikut tercatat */
const assertCancellable = (order: SalesOrder): void => {
  if (order.paid_at || !['confirmed', 'paid'].includes(order.status)) throw new ConflictError(`Pesanan ini ${describeStatus(order)}`);
  if (order.deliveries.some(({ status }) => status !== 'cancelled')) throw new ConflictError('Barangnya sudah ada yang dikirim. Batalkan sisanya lewat menu Return');
  const open = order.returns.find(({ status }) => status !== 'cancelled');
  if (open) throw new ConflictError(`Masih ada return ${open.return_no}. Selesaikan atau batalkan dulu`);
  if (isTransferToCheck(order)) throw new ConflictError('Ada bukti transfer yang belum dicek. Cek dulu uangnya, lalu batalkan');
};

/** Uang yang sudah masuk harus kembali ke customer dengan buktinya, selain DP yang hangus */
export const cancelSalesOrderService = async (id: string, input: CancelInput, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const reject_reason = parseReason(input?.reason);
  const seen = await sequelize.transaction((t) => lockFullOrder(id, requester, t));
  assertCancellable(seen);
  const side = seen.transfers.length > 0 && seen.payment_term !== 'full' ? parseSide(input?.cancelled_by) : null;
  // ditutup lebih dulu, supaya nomor VA yang masih berlaku tidak dibayar sesudah dibatalkan
  await closeOrderPayments(id, 'Sales Order dibatalkan', requester.email);
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    assertCancellable(order);
    if (order.transfers.length !== seen.transfers.length) throw new ConflictError('Baru ada pembayaran yang masuk. Muat ulang halamannya');
    const forfeited = side ? forfeitedOf(order, side) : 0;
    const refund_due = transferredAmount(order) - forfeited;
    const refund = refund_due > 0 && { refund_due, ...(await saveRefund(id, parseRefundProof(file), requester, t)) };
    await updateSalesOrder(
      id,
      { status: 'cancelled', cancelled_at: new Date(), cancelled_side: side, reject_reason, deposit_forfeited: forfeited || null, ...refund, updated_by: requester.email },
      t
    );
  });
  return getSalesOrderService(id, requester);
};
