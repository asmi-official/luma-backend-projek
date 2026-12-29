import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { resolveCompanyCode } from '../access/service';
import { findCompanyById } from '../company/repository';
import { uploadDocumentService } from '../documents/service';
import { generateSerialNumbers } from '../naming-series/service';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from '../sales-orders/model';
import { lockSalesOrder, updateSalesOrder } from '../sales-orders/repository';
import { getSalesOrderService, readOwnOrder } from '../sales-orders/service';
import { OWNER_ROLE } from '../users/model';
import type DeliveryOrder from './model';
import { renderDeliveryNote } from './note';
import { createDeliveryOrder, findDeliveryOrders, updateDeliveryOrder } from './repository';
import type { CreateDeliveryOrderInput } from './types';
import { parseDeliveryOrder } from './validation';

type OrderWithItems = SalesOrder & { items: SalesOrderItem[] };

/** SO-nya dikunci, supaya dua DO yang dibuat bersamaan tidak mengirim sisa yang sama */
const lockOwnOrder = async (id: string, requester: JwtPayload, t: Transaction) => {
  const order = (await readOwnOrder(id, requester, t)) as OrderWithItems;
  const { status } = (await lockSalesOrder(id, t))!;
  return { order, status, deliveries: await findDeliveryOrders(id, t) };
};

const sumQuantities = (deliveries: DeliveryOrder[], counts: (delivery: DeliveryOrder) => boolean): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { sales_order_item_id, quantity } of deliveries.filter(counts).flatMap(({ items }) => items)) {
    totals.set(sales_order_item_id, (totals.get(sales_order_item_id) ?? 0) + quantity);
  }
  return totals;
};

const assertWithinRest = (order: OrderWithItems, deliveries: DeliveryOrder[], quantities: Map<string, number>): void => {
  const shipped = sumQuantities(deliveries, ({ status }) => status !== 'cancelled');
  for (const [item_id, quantity] of quantities) {
    const item = order.items.find(({ id }) => id === item_id);
    if (!item) throw invalid('items', 'Ada produk yang tidak ada di Sales Order ini');
    const rest = item.quantity - (shipped.get(item_id) ?? 0);
    if (quantity > rest) throw new ConflictError(`${item.product_name} tinggal ${rest.toLocaleString('id-ID')} ${item.unit} yang belum dikirim`);
  }
};

export const createDeliveryOrderService = async (order_id: string, input: CreateDeliveryOrderInput | undefined, requester: JwtPayload) => {
  const { quantities, shipping } = parseDeliveryOrder(input);
  const id = randomUUID();
  await sequelize.transaction(async (t) => {
    const { order, status, deliveries } = await lockOwnOrder(order_id, requester, t);
    if (status !== 'paid') throw new ConflictError('DO hanya bisa dibuat untuk Sales Order yang sudah lunas dan belum selesai dikirim');
    assertWithinRest(order, deliveries, quantities);

    const { owner_id, company_id } = order;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [do_no] = await generateSerialNumbers({ type_naming_series: 'DELIVERY_ORDER', owner_id, prefix: 'DO', year: new Date().getFullYear(), company_code }, 1, t);
    const author = { created_by: requester.email, updated_by: requester.email };
    const items = [...quantities].map(([sales_order_item_id, quantity]) => ({ delivery_order_id: id, sales_order_item_id, quantity, owner_id }));
    await createDeliveryOrder({ id, do_no: do_no!, sales_order_id: order.id, ...shipping, company_id, owner_id, ...author }, items, t);
  });
  return { delivery_id: id, order: await getSalesOrderService(order_id, requester) };
};

const pickDelivery = (deliveries: DeliveryOrder[], id: string): DeliveryOrder => {
  const delivery = deliveries.find((row) => row.id === assertUuid(id, 'id', 'DO').toLowerCase());
  if (!delivery) throw new NotFoundError('DO tidak ditemukan');
  return delivery;
};

const assertShipping = ({ status }: DeliveryOrder): void => {
  if (status !== 'shipping') throw new ConflictError(status === 'received' ? 'DO ini sudah selesai' : 'DO ini sudah dibatalkan');
};

/** Surat jalan untuk dicetak dan dibawa ke customer */
export const getDeliveryNoteService = async (order_id: string, id: string, requester: JwtPayload) => {
  const { order, delivery } = await sequelize.transaction(async (t) => {
    const order = (await readOwnOrder(order_id, requester, t)) as OrderWithItems;
    return { order, delivery: pickDelivery(await findDeliveryOrders(order_id, t), id) };
  });
  if (delivery.status === 'cancelled') throw new ConflictError('DO ini sudah dibatalkan');
  const branch = await findCompanyById(order.company_id);
  const seller = { company_name: branch?.company_name ?? '-', address: branch?.address, phone: branch?.phone };
  return { name: `Surat-Jalan-${delivery.do_no.replace(/\//g, '-')}.pdf`, content: await renderDeliveryNote(order, delivery, seller) };
};

/** Foto surat jalan yang ditandatangani menyelesaikan DO, dan SO-nya kalau semua barangnya sudah diterima */
export const receiveDeliveryOrderService = async (order_id: string, id: string, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const photo = parseEvidence(file, 'photo', 'Foto surat jalan', 'surat-jalan');
  await sequelize.transaction(async (t) => {
    const { order, status, deliveries } = await lockOwnOrder(order_id, requester, t);
    const delivery = pickDelivery(deliveries, id);
    assertShipping(delivery);

    const author = { created_by: requester.email, updated_by: requester.email };
    const { file_url } = await uploadDocumentService(photo, { ...author, user_id: requester.user_id, ref_id: delivery.id, ref_type: 'FILE_DELIVERY_ORDER' }, t);
    const received_at = new Date();
    await updateDeliveryOrder(delivery.id, { status: 'received', receipt_url: file_url, received_at, updated_by: requester.email }, t);

    const received = sumQuantities(deliveries, (row) => row.status === 'received' || row.id === delivery.id);
    const isComplete = order.items.every((item) => (received.get(item.id) ?? 0) >= item.quantity);
    // SO yang uangnya sudah dikembalikan tetap batal
    if (isComplete && status === 'paid') await updateSalesOrder(order.id, { status: 'sent', sent_at: received_at, updated_by: requester.email }, t);
  });
  return getSalesOrderService(order_id, requester);
};

/** Tidak jadi dikirim atau salah isi; jumlahnya bisa dikirim lagi dengan DO baru */
export const cancelDeliveryOrderService = async (order_id: string, id: string, requester: JwtPayload) => {
  await sequelize.transaction(async (t) => {
    const delivery = pickDelivery((await lockOwnOrder(order_id, requester, t)).deliveries, id);
    assertShipping(delivery);
    await updateDeliveryOrder(delivery.id, { status: 'cancelled', cancelled_at: new Date(), updated_by: requester.email }, t);
  });
  return getSalesOrderService(order_id, requester);
};
