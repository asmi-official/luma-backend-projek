import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { formatPacked } from '../../utils/pack';
import { roundQuantity } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { signerName } from '../delivery-orders/lock';
import { saveOrderFile } from '../purchase-orders/lock';
import { parseTransferProof } from '../purchase-orders/proof';
import { acceptedLine, parseSupplierNote, saveArrival } from '../purchase-orders/receipt';
import type { ReceiveGoodsInput } from '../purchase-orders/types';
import { parseReceipt } from '../purchase-orders/validation';
import { recordOrderRefund } from '../purchases/purchase-order';
import { updateReturnOrder } from '../return-orders/repository';
import { cashOf } from '../return-orders/offset';
import { sendReturnDocument } from '../return-orders/whatsapp';
import { parseReason } from '../sales-orders/validation';
import { lockReturn } from './lock';
import { getPurchaseReturnService } from './service';
import { restoreReturnedStock } from './stock';

type File = Express.Multer.File | undefined;

const finished = async (requester: JwtPayload, t: Transaction) => ({ status: 'done' as const, finished_at: new Date(), finished_by: await signerName(requester, t) });

/** Pengganti menambah stok tanpa tagihan dan boleh datang bertahap; return selesai saat semuanya sudah datang */
export const receiveReplacementService = async (id: string, input: ReceiveGoodsInput | undefined, file: File, requester: JwtPayload) => {
  const { amounts, received_by } = parseReceipt(input);
  const photo = parseSupplierNote(file);
  const isFinished = await sequelize.transaction(async (t) => {
    const { order, current } = await lockReturn(id, requester, t, 'open');
    if (current.resolution !== 'replacement') throw new ConflictError('Return ini diselesaikan dengan uang kembali');

    const arrived = current.receipts.flatMap(({ items }) => items);
    const rests = current.items.map(({ purchase_order_item_id, quantity, purchase_order_item: item }) => {
      const before = arrived.filter((row) => row.purchase_order_item_id === purchase_order_item_id).reduce((sum, row) => sum + row.quantity, 0);
      const rest = roundQuantity(quantity - before);
      const amount = amounts.get(purchase_order_item_id!) ?? 0;
      if (amount > rest) throw new ConflictError(`${item.name} pengganti tinggal ${formatPacked(rest, item.unit, item)} yang belum datang`);
      return roundQuantity(rest - amount);
    });
    if ([...amounts.keys()].some((item_id) => !current.items.some((item) => item.purchase_order_item_id === item_id))) {
      throw invalid('items', 'Ada barang yang tidak ada di return ini');
    }
    const lines = new Map([...amounts].map(([item_id, quantity]) => [item_id, acceptedLine(quantity)]));
    await saveArrival(order, { lines, received_by, photo, return_order_id: id, notes: `Pengganti ${current.return_no}` }, requester, t);
    const isComplete = rests.every((rest) => rest === 0);
    if (isComplete) await updateReturnOrder(id, { ...(await finished(requester, t)), updated_by: requester.email }, t);
    return isComplete;
  });
  if (isFinished) await sendReturnDocument(id);
  return getPurchaseReturnService(id, requester);
};

/** Uang dari supplier, sebanyak yang disetujui, mengurangi Pengeluaran di tanggal diterimanya */
export const receiveRefundService = async (id: string, file: File, requester: JwtPayload) => {
  const proof = parseTransferProof(file);
  await sequelize.transaction(async (t) => {
    const { order, current } = await lockReturn(id, requester, t, 'open');
    if (current.resolution !== 'refund') throw new ConflictError('Return ini diselesaikan dengan barang pengganti');
    const saved = await saveOrderFile(proof, id, 'FILE_RETURN_ORDER', requester, t);
    const refund = { amount: cashOf(current), note: `Uang kembali ${current.return_no}`, purchase_date: wibDate(new Date()), proof: saved };
    await recordOrderRefund(order, refund, requester, t);
    await updateReturnOrder(id, { ...(await finished(requester, t)), refund_proof_url: saved.url, updated_by: requester.email }, t);
  });
  await sendReturnDocument(id);
  return getPurchaseReturnService(id, requester);
};

export const cancelPurchaseReturnService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { order, current } = await lockReturn(id, requester, t, 'proposed', 'revising', 'open');
    if (current.status === 'open' && Number(current.offset_amount) > 0) throw new ConflictError('Return ini sudah memotong hutang ke supplier, jadi tidak bisa dibatalkan');
    if (current.receipts.length > 0) throw new ConflictError('Barang penggantinya sudah mulai datang, jadi return ini tidak bisa dibatalkan');
    // sebelum resmi, stoknya belum pernah berkurang
    if (current.status === 'open') await restoreReturnedStock(current, order, requester, t);
    await updateReturnOrder(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
  });
  await sendReturnDocument(id);
  return getPurchaseReturnService(id, requester);
};
