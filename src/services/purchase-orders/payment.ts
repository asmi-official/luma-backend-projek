import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { wibDate } from '../../utils/time';
import { signerName } from '../delivery-orders/lock';
import { createPurchasePayment } from '../purchase-payments/repository';
import { sendPaymentDocument } from '../purchase-payments/whatsapp';
import { recordOrderExpense, recordOrderRefund } from '../purchases/purchase-order';
import { parseReason } from '../sales-orders/validation';
import { lockOwnPurchaseOrder, readOwnPurchaseOrder, saveOrderFile } from './lock';
import type PurchaseOrder from './model';
import type { PurchaseOrderAttributes } from './model';
import { parseTransferProof } from './proof';
import { updatePurchaseOrder } from './repository';
import type { ClosePurchaseOrderInput, PayPurchaseOrderInput } from './types';
import { lineTotal, parsePaidDate, sumLines } from './validation';
import { billedLines, receivedLines, toView } from './view';

type File = Express.Multer.File | undefined;

/** Dibayar penuh sekali, sebelum atau sesudah barangnya datang, lalu tercatat di Pengeluaran. Buktinya dikirim ke supplier untuk dicek */
export const payPurchaseOrderService = async (id: string, input: PayPurchaseOrderInput | undefined, file: File, requester: JwtPayload) => {
  const purchase_date = parsePaidDate(input?.paid_date);
  const proof = parseTransferProof(file);
  const payment_id = await sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(id, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    if (order.paid_at) throw new ConflictError('PO ini sudah dibayar');
    const lines = billedLines(order);
    const amount = sumLines(lines);
    const saved = await saveOrderFile(proof, order.id, 'FILE_PURCHASE_ORDER', requester, t);
    const purchase_id = await recordOrderExpense(
      order,
      {
        purchase_date,
        note: `Pembayaran ${order.po_no}`,
        lines: lines.map(({ name, quantity, unit, price }) => ({ name, quantity, unit, price, subtotal: lineTotal({ quantity, price }) })),
        proof: saved,
      },
      requester,
      t
    );
    const recorded_by = await signerName(requester, t);
    await updatePurchaseOrder(id, { paid_at: new Date(), paid_by: recorded_by, paid_amount: amount, updated_by: requester.email }, t);
    const payment = await createPurchasePayment(
      { purchase_order_id: id, purchase_id, kind: 'full', amount, bill_total: amount, paid_total: amount, paid_date: purchase_date, proof_url: saved.url, recorded_by, owner_id: order.owner_id },
      t
    );
    return payment.id;
  });
  await sendPaymentDocument(payment_id);
  return sequelize.transaction(async (t) => toView(await readOwnPurchaseOrder(id, requester, t)));
};

/** PO yang sudah dibayar baru bisa ditutup sesudah uang barang yang tidak datang kembali, dengan buktinya */
const refundUndelivered = async (order: PurchaseOrder, file: File, requester: JwtPayload, t: Transaction): Promise<void> => {
  if (!order.paid_amount) return;
  const amount = order.paid_amount - sumLines(receivedLines(order));
  // selisih pembulatan bisa membuatnya nol
  if (amount <= 0) return;
  const proof = await saveOrderFile(parseTransferProof(file), order.id, 'FILE_PURCHASE_ORDER', requester, t);
  await recordOrderRefund(order, { amount, note: `Uang kembali ${order.po_no}`, purchase_date: wibDate(new Date()), proof }, requester, t);
};

/** PO yang terbit tidak pernah dihapus: yang tidak jadi ditutup dengan alasan dan tetap tersimpan */
const finishEarly = (
  id: string,
  input: ClosePurchaseOrderInput | undefined,
  file: File,
  requester: JwtPayload,
  decide: (order: PurchaseOrder, record: { at: Date; by: string; reason: string }) => Partial<PurchaseOrderAttributes>
) => {
  const reason = parseReason(input?.reason);
  return sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(id, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    const change = decide(order, { at: new Date(), by: await signerName(requester, t), reason });
    await refundUndelivered(order, file, requester, t);
    await updatePurchaseOrder(id, { ...change, updated_by: requester.email }, t);
    return toView(await readOwnPurchaseOrder(id, requester, t));
  });
};

export const cancelPurchaseOrderService = (id: string, input: ClosePurchaseOrderInput | undefined, file: File, requester: JwtPayload) =>
  finishEarly(id, input, file, requester, ({ status }, { at, by, reason }) => {
    if (status !== 'ordered') throw new ConflictError('Barang PO ini sudah datang, jadi tidak bisa dibatalkan');
    return { status: 'cancelled', cancelled_at: at, cancelled_by: by, cancel_reason: reason };
  });

/** Sisa barang tidak dikirim supplier; yang dibayar hanya yang sudah datang */
export const closePurchaseOrderService = (id: string, input: ClosePurchaseOrderInput | undefined, file: File, requester: JwtPayload) =>
  finishEarly(id, input, file, requester, ({ status }, { at, by, reason }) => {
    if (status === 'ordered') throw new ConflictError('Belum ada barang yang datang. Batalkan PO-nya kalau tidak jadi');
    if (status === 'received') throw new ConflictError('Barang PO ini sudah selesai diterima');
    return { status: 'received', received_at: at, closed_at: at, closed_by: by, close_reason: reason };
  });
