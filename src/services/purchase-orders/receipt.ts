import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { formatQuantity, roundQuantity } from '../../utils/quantity';
import { signerName } from '../delivery-orders/lock';
import { receiveStock } from '../inventory/stock';
import { lockOwnPurchaseOrder, readOwnPurchaseOrder, saveOrderFile } from './lock';
import type PurchaseOrder from './model';
import { createReceipt, updatePurchaseOrder } from './repository';
import type { ReceiveGoodsInput } from './types';
import { parseReceipt } from './validation';
import { sumReceived, toView } from './view';

/** Foto surat jalan supplier, untuk barang PO dan barang pengganti return */
export const parseSupplierNote = (file: Express.Multer.File | undefined) => parseEvidence(file, 'photo', 'Foto surat jalan supplier', 'surat-jalan-supplier');

type Arrival = { amounts: Map<string, number>; received_by: string; photo: Express.Multer.File; return_order_id?: string; notes: string };

/** Mencatat kedatangan dan langsung menambah stok Inventory cabang pemesan */
export const saveArrival = async (order: PurchaseOrder, { amounts, received_by, photo, return_order_id, notes }: Arrival, requester: JwtPayload, t: Transaction) => {
  const { id: purchase_order_id, company_id, owner_id } = order;
  const id = randomUUID();
  const arrived = order.items.flatMap((item) => (amounts.has(item.id) ? [{ item, quantity: amounts.get(item.id)! }] : []));
  const batchIds = await receiveStock(
    arrived.map(({ item: { name, unit_id, products }, quantity }) => ({ name, unit_id, products, quantity })),
    { company_id, owner_id, user_id: requester.user_id, email: requester.email, notes },
    t
  );
  await createReceipt(
    {
      id,
      purchase_order_id,
      return_order_id,
      photo_url: (await saveOrderFile(photo, id, 'FILE_PURCHASE_RECEIPT', requester, t)).url,
      received_by,
      recorded_by: await signerName(requester, t),
      owner_id,
    },
    arrived.map(({ item, quantity }, i) => ({ purchase_receipt_id: id, purchase_order_item_id: item.id, quantity, inventory_id: batchIds[i]!, owner_id })),
    t
  );
};

/** Yang datang tidak boleh melebihi sisa pesanan; kelebihan kirim adalah pembelian baru */
const assertExpected = (order: PurchaseOrder, amounts: Map<string, number>): boolean => {
  const received = sumReceived(order);
  for (const id of amounts.keys()) if (!order.items.some((item) => item.id === id)) throw invalid('items', 'Ada barang yang tidak ada di PO ini');
  return order.items
    .map(({ id, name, unit, quantity }) => {
      const rest = roundQuantity(quantity - (received.get(id) ?? 0));
      const amount = amounts.get(id) ?? 0;
      if (amount > rest) throw new ConflictError(`${name} tinggal ${formatQuantity(rest)} ${unit} yang belum datang`);
      return amount === rest;
    })
    .every(Boolean);
};

export const receiveGoodsService = async (id: string, input: ReceiveGoodsInput | undefined, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const { amounts, received_by } = parseReceipt(input);
  const photo = parseSupplierNote(file);
  return sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(id, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    if (order.status === 'received') throw new ConflictError('Barang PO ini sudah selesai diterima');
    const isComplete = assertExpected(order, amounts);
    await saveArrival(order, { amounts, received_by, photo, notes: `Dari ${order.po_no}` }, requester, t);
    await updatePurchaseOrder(order.id, { ...(isComplete ? { status: 'received', received_at: new Date() } : { status: 'partial' }), updated_by: requester.email }, t);
    return toView(await readOwnPurchaseOrder(id, requester, t));
  });
};
