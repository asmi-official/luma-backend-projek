import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { formatPacked } from '../../utils/pack';
import { roundQuantity } from '../../utils/quantity';
import { signerName } from '../delivery-orders/lock';
import { receiveStock } from '../inventory/stock';
import { lockOwnPurchaseOrder, readOwnPurchaseOrder, saveOrderFile } from './lock';
import type PurchaseOrderItem from '../purchase-order-items/model';
import type { PurchaseReceiptItemAttributes } from '../purchase-receipt-items/model';
import type PurchaseOrder from './model';
import type { PurchaseOrderAttributes } from './model';
import { createReceipt, updatePurchaseOrder } from './repository';
import type { ReceiveGoodsInput } from './types';
import { parseArrival, type ArrivedItem } from './validation';
import { sumReceived } from './goods';
import { dueDateFrom } from '../payment-terms/terms';
import { toView } from './view';

type File = Express.Multer.File;

/** Foto surat jalan supplier, untuk barang PO dan barang pengganti return */
export const parseSupplierNote = (file: File | undefined) => parseEvidence(file, 'photo', 'Foto surat jalan supplier', 'surat-jalan-supplier');

/** Satu barang yang datang, sudah dibagi menurut nasibnya */
type ArrivalLine = Pick<PurchaseReceiptItemAttributes, 'quantity' | 'rejected_quantity' | 'reject_reason' | 'bonus_quantity' | 'excess_quantity'>;

export const acceptedLine = (quantity: number): ArrivalLine => ({ quantity, rejected_quantity: 0, reject_reason: null, bonus_quantity: 0, excess_quantity: 0 });

type Arrival = { lines: Map<string, ArrivalLine>; received_by: string; photo: File; reject_photo?: File | null; return_order_id?: string; notes: string };

/** Yang diterima dan bonusnya masuk stok Inventory cabang pemesan. Balasannya id stok masuk per barang PO */
const stockArrival = async (order: PurchaseOrder, { lines, notes }: Arrival, requester: JwtPayload, t: Transaction): Promise<Map<string, string>> => {
  const { company_id, owner_id } = order;
  const arrived = order.items.flatMap((item) => {
    const line = lines.get(item.id);
    const quantity = line ? roundQuantity(line.quantity + line.bonus_quantity) : 0;
    return quantity > 0 ? [{ item, quantity, paid: item.price * line!.quantity }] : [];
  });
  const kept = arrived.map(({ item, quantity }) => {
    // bonusnya gratis, jadi harga yang dibayar dibagi semua barang bernama sama yang masuk stok
    const same = arrived.filter(({ item: { name } }) => name.toLowerCase() === item.name.toLowerCase());
    return { item, quantity, unit_cost: roundQuantity(same.reduce((sum, { paid }) => sum + paid, 0) / same.reduce((sum, row) => sum + row.quantity, 0)) };
  });
  const batchIds = await receiveStock(
    kept.map(({ item: { name, unit_id, products, pack_unit, pack_size }, ...stocked }) => ({ name, unit_id, products, pack_unit, pack_size, ...stocked })),
    { company_id, owner_id, user_id: requester.user_id, email: requester.email, notes },
    t
  );
  return new Map(kept.map(({ item }, i) => [item.id, batchIds[i]!]));
};

/** Mencatat kedatangan dan langsung menambah stok */
export const saveArrival = async (order: PurchaseOrder, arrival: Arrival, requester: JwtPayload, t: Transaction): Promise<void> => {
  const { lines, received_by, photo, reject_photo, return_order_id } = arrival;
  const { id: purchase_order_id, owner_id } = order;
  const id = randomUUID();
  const batchIds = await stockArrival(order, arrival, requester, t);
  const savePhoto = async (file: File) => (await saveOrderFile(file, id, 'FILE_PURCHASE_RECEIPT', requester, t)).url;
  await createReceipt(
    {
      id,
      purchase_order_id,
      return_order_id,
      photo_url: await savePhoto(photo),
      reject_photo_url: reject_photo ? await savePhoto(reject_photo) : null,
      received_by,
      recorded_by: await signerName(requester, t),
      owner_id,
    },
    [...lines].map(([item_id, line]) => ({ purchase_receipt_id: id, purchase_order_item_id: item_id, ...line, inventory_id: batchIds.get(item_id) ?? null, owner_id })),
    t
  );
};

/** Yang baik mengisi sisa pesanan lebih dulu; kelebihannya bonus atau dikembalikan, karena membeli lebih berarti PO baru */
const splitArrival = (item: PurchaseOrderItem, rest: number, { arrived, rejected, reject_reason, extra }: ArrivedItem): ArrivalLine => {
  const good = roundQuantity(arrived - rejected);
  const quantity = Math.min(good, rest);
  const over = roundQuantity(good - quantity);
  if (over > 0 && !extra) {
    throw new ConflictError(`${item.name} tinggal ${formatPacked(rest, item.unit, item)} yang belum datang. Pilih kelebihannya dikembalikan atau bonus dari supplier`);
  }
  return { quantity, rejected_quantity: rejected, reject_reason, bonus_quantity: extra === 'bonus' ? over : 0, excess_quantity: extra === 'return' ? over : 0 };
};

const readArrival = (order: PurchaseOrder, items: Map<string, ArrivedItem>) => {
  const received = sumReceived(order);
  if ([...items.keys()].some((id) => !order.items.some((item) => item.id === id))) throw invalid('items', 'Ada barang yang tidak ada di PO ini');
  const restOf = ({ id, quantity }: PurchaseOrderItem) => roundQuantity(quantity - (received.get(id) ?? 0));
  const lines = new Map(order.items.flatMap((item) => (items.has(item.id) ? [[item.id, splitArrival(item, restOf(item), items.get(item.id)!)] as const] : [])));
  return { lines, isComplete: order.items.every((item) => (lines.get(item.id)?.quantity ?? 0) === restOf(item)) };
};

/** Semua barang sudah datang. Jatuh tempo sisanya baru bisa dihitung sekarang */
export const finishFields = (order: PurchaseOrder, received_at: Date): Partial<PurchaseOrderAttributes> => ({
  status: 'received',
  received_at,
  ...(!order.paid_at && { due_date: dueDateFrom(received_at, order) }),
});

/** Kalau semua yang datang ditolak, PO-nya masih menunggu seperti belum pernah datang */
const nextStatus = (order: PurchaseOrder, { lines, isComplete }: ReturnType<typeof readArrival>): Partial<PurchaseOrderAttributes> => {
  if (isComplete) return finishFields(order, new Date());
  return { status: [...lines.values()].some(({ quantity }) => quantity > 0) ? 'partial' : order.status };
};

type ArrivalPhotos = { photo?: File; reject_photo?: File };

export const receiveGoodsService = async (id: string, input: ReceiveGoodsInput | undefined, files: ArrivalPhotos, requester: JwtPayload) => {
  const { items, received_by } = parseArrival(input);
  const photo = parseSupplierNote(files.photo);
  const hasRejected = [...items.values()].some(({ rejected }) => rejected > 0);
  const reject_photo = hasRejected ? parseEvidence(files.reject_photo, 'reject_photo', 'Foto barang yang ditolak', 'barang-ditolak') : null;
  return sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(id, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    if (order.status === 'received') throw new ConflictError('Barang PO ini sudah selesai diterima. Untuk membeli lagi, buat PO baru');
    const arrival = readArrival(order, items);
    await saveArrival(order, { lines: arrival.lines, received_by, photo, reject_photo, notes: `Dari ${order.po_no}` }, requester, t);
    await updatePurchaseOrder(order.id, { ...nextStatus(order, arrival), updated_by: requester.email }, t);
    return toView(await readOwnPurchaseOrder(id, requester, t));
  });
};
