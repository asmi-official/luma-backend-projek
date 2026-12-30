import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { formatPacked } from '../../utils/pack';
import { branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { assertShippable } from '../customer-credits/hold';
import { recordMaterialUses } from '../material-uses/service';
import { generateSerialNumbers } from '../naming-series/service';
import { sumUnfulfilled } from '../return-orders/repository';
import { syncOrderSaleCosts } from '../sales-orders/cost';
import { getSalesOrderService, readOwnOrder } from '../sales-orders/service';
import { parseReason } from '../sales-orders/validation';
import { OWNER_ROLE } from '../users/model';
import { parseReturned, saveHandovers } from './handover';
import { assertStatus, lockOwnOrder, pickDelivery, signerName, type OrderWithItems } from './lock';
import type DeliveryOrder from './model';
import { createDeliveryOrder, findAllDeliveryOrders, findDeliveryOrders, sumQuantities, updateDeliveryOrder } from './repository';
import { restockReturned, returnDeliveryMaterials, takeDeliveryStock } from './stock';
import type { CreateDeliveryOrderInput, DeliveryListQuery, DeliveryOutcomeInput } from './types';
import { parseDeliveryOrder, parseDeliveryStage, type parseShipping } from './validation';
import { buildDeliveryNote, sendDeliveryNote } from './whatsapp';

export const getDeliveryOrdersService = async (requester: JwtPayload, { status, company_id, search }: DeliveryListQuery, page: number, limit: number) => {
  const stage = parseDeliveryStage(status);
  return sequelize.transaction(async (t) => {
    const scope = await branchScope(requester, await resolveOwnerId(requester, t), company_id, t);
    return findAllDeliveryOrders(scope, stage, search?.trim(), page, limit, t);
  });
};

/** Yang sedang atau sudah dikembalikan uangnya lewat Return tidak boleh ikut terkirim */
const assertWithinRest = async (order: OrderWithItems, deliveries: DeliveryOrder[], quantities: Map<string, number>, t: Transaction): Promise<void> => {
  const shipped = sumQuantities(deliveries, ({ status }) => status !== 'cancelled');
  const held = await sumUnfulfilled([order.id], t);
  for (const [item_id, quantity] of quantities) {
    const item = order.items.find(({ id }) => id === item_id);
    if (!item) throw invalid('items', 'Ada produk yang tidak ada di Sales Order ini');
    const rest = item.quantity - (shipped.get(item_id) ?? 0) - (held.get(item_id) ?? 0);
    if (quantity > rest) throw new ConflictError(`${item.product_name} tinggal ${formatPacked(rest, item.unit, item)} yang belum dikirim${held.has(item_id) ? ', selebihnya ada di menu Return' : ''}`);
  }
};

type DeliveryDraft = { order: OrderWithItems; quantities: Map<string, number>; shipping: ReturnType<typeof parseShipping>; return_order_id?: string };

/** Menerbitkan DO dan memotong stoknya; jumlahnya sudah diperiksa pemanggil, yang juga mengunci SO-nya */
export const issueDelivery = async ({ order, quantities, shipping, return_order_id }: DeliveryDraft, requester: JwtPayload, t: Transaction): Promise<string> => {
  const id = randomUUID();
  const { owner_id, company_id } = order;
  const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
  const [do_no] = await generateSerialNumbers({ type_naming_series: 'DELIVERY_ORDER', owner_id, prefix: 'DO', year: new Date().getFullYear(), company_code }, 1, t);
  const author = { created_by: requester.email, updated_by: requester.email };
  const { stocks, plans } = await takeDeliveryStock(order, quantities, requester.email, t);
  const items = [...quantities].map(([sales_order_item_id, quantity]) => ({
    delivery_order_id: id,
    sales_order_item_id,
    quantity,
    ...stocks.get(sales_order_item_id),
    owner_id,
  }));
  await createDeliveryOrder({ id, do_no: do_no!, sales_order_id: order.id, return_order_id, ...shipping, issued_by: await signerName(requester, t), company_id, owner_id, ...author }, items, t);
  await recordMaterialUses(plans, { delivery_order_id: id }, { owner_id, email: requester.email }, t);
  await syncOrderSaleCosts(order.id, t);
  return id;
};

export const createDeliveryOrderService = async (order_id: string, input: CreateDeliveryOrderInput | undefined, requester: JwtPayload) => {
  const { quantities, shipping } = parseDeliveryOrder(input);
  const id = await sequelize.transaction(async (t) => {
    const { order, deliveries } = await lockOwnOrder(order_id, requester, t);
    await assertShippable(order, t);
    await assertWithinRest(order, deliveries, quantities, t);
    return issueDelivery({ order, quantities, shipping }, requester, t);
  });
  if (shipping.courier) await sendDeliveryNote(id);
  return { delivery_id: id, order: await getSalesOrderService(order_id, requester) };
};

/** Surat jalan untuk dicetak dan dibawa ke customer */
export const getDeliveryNoteService = async (order_id: string, id: string, requester: JwtPayload) => {
  const { order, delivery } = await sequelize.transaction(async (t) => {
    const order = (await readOwnOrder(order_id, requester, t)) as OrderWithItems;
    return { order, delivery: pickDelivery(await findDeliveryOrders(order_id, t), id) };
  });
  assertStatus(delivery, 'shipping', 'checking', 'received');
  return buildDeliveryNote(order, delivery);
};

/** DO yang terbit tidak bisa diubah atau dihapus. Yang salah dibatalkan dengan alasan dan tetap tersimpan; jumlahnya dikirim lagi dengan DO baru. Barang yang hilang atau rusak di jalan tidak kembali ke stok */
export const cancelDeliveryOrderService = async (order_id: string, id: string, input: DeliveryOutcomeInput | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const { order, deliveries } = await lockOwnOrder(order_id, requester, t);
    const delivery = pickDelivery(deliveries, id);
    assertStatus(delivery, 'shipping');
    const returned = parseReturned(input, delivery);
    await returnDeliveryMaterials(delivery, input?.is_made, requester.email, t);
    await restockReturned(order, delivery, returned, requester.email, t);
    await saveHandovers(delivery, returned, t);
    await updateDeliveryOrder(delivery.id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
    await syncOrderSaleCosts(order.id, t);
  });
  return getSalesOrderService(order_id, requester);
};
