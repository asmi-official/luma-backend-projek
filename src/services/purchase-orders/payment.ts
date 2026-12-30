import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { wibDate } from '../../utils/time';
import { toBoughtUnit } from '../../utils/pack';
import { signerName } from '../delivery-orders/lock';
import { depositOf } from '../payment-terms/terms';
import type { PurchasePaymentKind } from '../purchase-payments/model';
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
import { billedTotal, dueNow, receivedValue } from './bill';
import { billedLines } from './goods';
import { finishFields } from './receipt';
import { toView } from './view';

type File = Express.Multer.File | undefined;

const PAYMENT_NAMES = { full: 'Pembayaran', deposit: 'DP', final: 'Pelunasan' } as const;

const kindOf = (order: PurchaseOrder): PurchasePaymentKind => {
  if (order.payment_term !== 'deposit') return 'full';
  return depositOf(order) > (order.paid_amount ?? 0) ? 'deposit' : 'final';
};

/** Pembayaran penuh dirinci per barang; DP, pelunasan, dan yang dipotong supplier atau return cukup satu baris */
const expenseLines = (order: PurchaseOrder, amount: number, label: string) => {
  const lines = billedLines(order).filter(({ price }) => price > 0);
  if (amount !== sumLines(lines)) return [{ name: `${label} ${order.po_no}`, quantity: 1, unit: 'kali', price: amount, subtotal: amount }];
  return lines.map(({ name, quantity, unit, pack_unit, pack_size, price }) => ({
    name,
    ...toBoughtUnit({ quantity, unit, pack_unit, pack_size, price }),
    subtotal: lineTotal({ quantity, price }),
  }));
};

/** Sesuai jadwalnya: penuh, DP, atau sisanya, sebelum atau sesudah barangnya datang. Tercatat di Pengeluaran, dan buktinya dikirim ke supplier untuk dicek */
export const payPurchaseOrderService = async (id: string, input: PayPurchaseOrderInput | undefined, file: File, requester: JwtPayload) => {
  const purchase_date = parsePaidDate(input?.paid_date);
  const proof = parseTransferProof(file);
  const payment_id = await sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(id, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    if (order.paid_at) throw new ConflictError('PO ini sudah dibayar');
    const [amount, bill_total, kind] = [dueNow(order), billedTotal(order), kindOf(order)];
    // dua orang yang menekan Bayar DP bersamaan tidak boleh membayar DP lalu pelunasannya
    if (input?.amount !== undefined && Number(input.amount) !== amount) throw new ConflictError('Tagihannya baru saja berubah. Muat ulang halamannya');
    const paid_total = (order.paid_amount ?? 0) + amount;
    const label = PAYMENT_NAMES[kind];
    const saved = await saveOrderFile(proof, order.id, 'FILE_PURCHASE_ORDER', requester, t);
    const purchase_id = await recordOrderExpense(order, { purchase_date, note: `${label} ${order.po_no}`, lines: expenseLines(order, amount, label), proof: saved }, requester, t);
    const recorded_by = await signerName(requester, t);
    const settled = paid_total >= bill_total && { paid_at: new Date(), paid_by: recorded_by };
    await updatePurchaseOrder(id, { paid_amount: paid_total, ...settled, updated_by: requester.email }, t);
    const payment = await createPurchasePayment(
      { purchase_order_id: id, purchase_id, kind, amount, bill_total, paid_total, paid_date: purchase_date, proof_url: saved.url, recorded_by, owner_id: order.owner_id },
      t
    );
    return payment.id;
  });
  await sendPaymentDocument(payment_id);
  return sequelize.transaction(async (t) => toView(await readOwnPurchaseOrder(id, requester, t)));
};

/** Uang yang lebih dari harga barang yang datang harus kembali dulu, dengan buktinya */
const refundUndelivered = async (order: PurchaseOrder, file: File, requester: JwtPayload, t: Transaction): Promise<void> => {
  if (!order.paid_amount) return;
  // return yang memotong hutang mengurangi harga barang yang datang
  const credit = order.paid_at ? 0 : Number(order.credit_amount);
  const amount = order.paid_amount + credit - receivedValue(order);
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
  finishEarly(id, input, file, requester, (order, { at, by, reason }) => {
    const { status } = order;
    if (status === 'ordered') throw new ConflictError('Belum ada barang yang datang. Batalkan PO-nya kalau tidak jadi');
    if (status === 'received') throw new ConflictError('Barang PO ini sudah selesai diterima');
    // yang sudah dibayar menutup harga barang yang datang berarti lunas; selebihnya masih hutang
    const owed = receivedValue(order) - Number(order.credit_amount) - (order.paid_amount ?? 0);
    const settled = !order.paid_at && owed <= 0 && { paid_at: at, paid_by: by, paid_amount: order.paid_amount ?? 0, due_date: null };
    return { ...finishFields(order, at), ...settled, closed_at: at, closed_by: by, close_reason: reason };
  });
