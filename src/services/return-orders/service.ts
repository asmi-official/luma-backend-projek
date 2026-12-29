import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { lockOwnOrder, pickDelivery, signerName, type LockedOrder } from '../delivery-orders/lock';
import type DeliveryOrder from '../delivery-orders/model';
import { deliveredQuantity, findDeliveryOrder } from '../delivery-orders/repository';
import { issueDelivery } from '../delivery-orders/service';
import type { CreateDeliveryOrderInput } from '../delivery-orders/types';
import { parseShipping } from '../delivery-orders/validation';
import { sendDeliveryNote } from '../delivery-orders/whatsapp';
import { uploadDocumentService } from '../documents/service';
import { generateSerialNumbers } from '../naming-series/service';
import { parseReason } from '../sales-orders/validation';
import { readAvailableStocks } from '../products/makeable';
import { findPaidOrderPayment } from '../transactions/repository';
import { OWNER_ROLE } from '../users/model';
import type ReturnOrder from './model';
import { pendingReplacements } from './replacement';
import {
  createReturnOrder,
  findAllReturnOrders,
  findReturnableDeliveries,
  findReturnOrder,
  returnedKey,
  saveRefundShares,
  searchReturns,
  sumReturned,
  updateReturnOrder,
} from './repository';
import type { CreateReturnOrderInput, ReturnOrderListQuery } from './types';
import { parseReturnOrder, parseReturnStatus, splitRefund } from './validation';

const NOT_FOUND = 'Return tidak ditemukan';

const readOwnReturn = async (id: string, requester: JwtPayload, t: Transaction): Promise<ReturnOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const found = await findReturnOrder({ id: assertUuid(id, 'id', 'Return'), owner_id, type: 'sales' }, t);
  if (!found) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, found.company_id, t, NOT_FOUND);
  return found;
};

/** Untuk layar return: stok sekarang di setiap barangnya, supaya terlihat apakah penggantinya bisa dikirim */
const withStock = async (returns: ReturnOrder[], t: Transaction) => {
  const stockOf = await readAvailableStocks(returns.flatMap(({ items }) => items.map(({ sales_order_item }) => sales_order_item.product_id)), t);
  return returns.map((row) => ({
    ...(row.toJSON() as unknown as ReturnOrder),
    items: row.items.map((item) => ({ ...item.toJSON(), ...stockOf(item.sales_order_item.product_id) })),
  }));
};

const readReturnView = async (id: string, requester: JwtPayload, t: Transaction) => (await withStock([await readOwnReturn(id, requester, t)], t))[0]!;

export const getReturnOrderService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readReturnView(id, requester, t));

export const getReturnOrdersService = async (requester: JwtPayload, { status, company_id, search }: ReturnOrderListQuery, page: number, limit: number) => {
  const state = parseReturnStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [{ type: 'sales' }, await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchReturns(search.trim()));
    const { rows, count } = await findAllReturnOrders({ [Op.and]: conditions }, page, limit, t);
    return { rows: await withStock(rows, t), count };
  });
};

/** DO yang bisa dipilih di form, dengan sisa tiap barang yang masih bisa di-return */
export const getReturnableDeliveriesService = async (requester: JwtPayload, { company_id, search }: ReturnOrderListQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const scope = await branchScope(requester, await resolveOwnerId(requester, t), company_id, t);
    const { rows, count } = await findReturnableDeliveries(scope, search?.trim(), page, limit, t);
    const returned = await sumReturned(rows.map(({ id }) => id), t);
    return {
      count,
      rows: rows.map(({ id, do_no, received_at, sales_order, items }) => ({
        id,
        do_no,
        received_at,
        so_no: sales_order.so_no,
        buyer_name: sales_order.buyer_name,
        items: items.map((item) => ({
          item_id: item.sales_order_item_id,
          product_name: item.sales_order_item.product_name,
          unit: item.sales_order_item.unit,
          rest: deliveredQuantity(item) - (returned.get(returnedKey(id, item.sales_order_item_id)) ?? 0),
        })),
      })),
    };
  });

const assertReturnable = async ({ order, status }: LockedOrder, delivery: DeliveryOrder, quantities: Map<string, number>, t: Transaction): Promise<void> => {
  if (delivery.status !== 'received') throw new ConflictError('Return hanya untuk DO yang sudah selesai');
  if (status !== 'paid' && status !== 'sent') throw new ConflictError('Sales Order ini sudah dibatalkan dan uangnya sudah dikembalikan');
  const returned = await sumReturned([delivery.id], t);
  for (const [item_id, quantity] of quantities) {
    const sent = delivery.items.find(({ sales_order_item_id }) => sales_order_item_id === item_id);
    const item = order.items.find(({ id }) => id === item_id);
    if (!sent || !item) throw invalid('items', 'Ada produk yang tidak ada di DO ini');
    const rest = deliveredQuantity(sent) - (returned.get(returnedKey(delivery.id, item_id)) ?? 0);
    if (quantity > rest) throw new ConflictError(`${item.product_name} dari DO ini tinggal ${rest.toLocaleString('id-ID')} ${item.unit} yang bisa dikembalikan`);
  }
};

const FILE_REF_TYPE = 'FILE_RETURN_ORDER';

const saveFile = async (file: Express.Multer.File, ref_id: string, { user_id, email }: JwtPayload, t: Transaction): Promise<string> =>
  (await uploadDocumentService(file, { user_id, created_by: email, updated_by: email, ref_id, ref_type: FILE_REF_TYPE }, t)).file_url;

/** Yang terbit tidak bisa diubah atau dihapus. Yang salah dibatalkan dengan alasan dan tetap tersimpan */
export const createReturnOrderService = async (input: CreateReturnOrderInput | undefined, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const { delivery_order_id, quantities, agreement } = parseReturnOrder(input);
  const photo = parseEvidence(file, 'photo', 'Foto barang', 'barang-return');
  const id = randomUUID();
  return sequelize.transaction(async (t) => {
    const found = await findDeliveryOrder(delivery_order_id, t);
    if (!found) throw new NotFoundError('DO tidak ditemukan');
    const locked = await lockOwnOrder(found.sales_order_id, requester, t);
    const delivery = pickDelivery(locked.deliveries, delivery_order_id);
    await assertReturnable(locked, delivery, quantities, t);

    const { id: sales_order_id, owner_id, company_id } = locked.order;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [return_no] = await generateSerialNumbers({ type_naming_series: 'RETURN_ORDER', owner_id, prefix: 'RT', year: new Date().getFullYear(), company_code }, 1, t);
    await createReturnOrder(
      {
        id,
        return_no: return_no!,
        ...agreement,
        sales_order_id,
        delivery_order_id: delivery.id,
        photo_url: await saveFile(photo, id, requester, t),
        issued_by: await signerName(requester, t),
        company_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      [...quantities].map(([sales_order_item_id, quantity]) => ({ return_order_id: id, sales_order_item_id, quantity, owner_id })),
      t
    );
    return readReturnView(id, requester, t);
  });
};

/** SO-nya dikunci seperti di DO, lalu return-nya dibaca ulang karena bisa saja baru diselesaikan orang lain */
const lockOpenReturn = async (id: string, requester: JwtPayload, t: Transaction) => {
  const locked = await lockOwnOrder((await readOwnReturn(id, requester, t)).sales_order_id!, requester, t);
  const current = await readOwnReturn(id, requester, t);
  if (current.status !== 'open') throw new ConflictError(current.status === 'done' ? 'Return ini sudah selesai' : 'Return ini sudah dibatalkan');
  return { locked, current, sentDeliveries: current.replacements.filter(({ status }) => status !== 'cancelled') };
};

/** Barang pengganti dikirim dengan DO tanpa tagihan; return-nya selesai saat semuanya diterima customer */
export const sendReplacementService = async (id: string, input: CreateDeliveryOrderInput | undefined, requester: JwtPayload) => {
  const shipping = parseShipping(input);
  const { delivery_id, result } = await sequelize.transaction(async (t) => {
    const { locked, current, sentDeliveries } = await lockOpenReturn(id, requester, t);
    if (current.resolution !== 'replacement') throw new ConflictError('Return ini diselesaikan dengan uang kembali');
    const running = sentDeliveries.find(({ status }) => status !== 'received');
    if (running) throw new ConflictError(`Barang penggantinya sudah dikirim dengan ${running.do_no}`);
    const quantities = pendingReplacements(current, ({ status }) => status !== 'cancelled');
    const delivery_id = await issueDelivery({ order: locked.order, quantities, shipping, return_order_id: current.id }, requester, t);
    return { delivery_id, result: await readReturnView(id, requester, t) };
  });
  if (shipping.courier) await sendDeliveryNote(delivery_id);
  return { delivery_id, return_order: result };
};

/** Uangnya ditransfer sendiri oleh usaha; Luma mencatat jumlah dan buktinya, lalu penjualan di laporan berkurang */
export const refundReturnService = async (id: string, input: { amount?: unknown } | undefined, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const proof = parseEvidence(file, 'proof', 'Bukti transfer', 'bukti-transfer');
  return sequelize.transaction(async (t) => {
    const { current } = await lockOpenReturn(id, requester, t);
    if (current.resolution !== 'refund') throw new ConflictError('Return ini diselesaikan dengan barang pengganti');
    const { amount, shares } = splitRefund(
      current.items.map(({ id: item_id, quantity, sales_order_item: { price } }) => ({ id: item_id, quantity, price: Number(price) })),
      input?.amount
    );
    await saveRefundShares(shares, t);
    await updateReturnOrder(
      id,
      {
        status: 'done',
        refund_amount: amount,
        refund_proof_url: await saveFile(proof, id, requester, t),
        is_test: (await findPaidOrderPayment(current.sales_order_id!, t))?.is_test ?? false,
        finished_at: new Date(),
        finished_by: await signerName(requester, t),
        updated_by: requester.email,
      },
      t
    );
    return readReturnView(id, requester, t);
  });
};

export const cancelReturnOrderService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  return sequelize.transaction(async (t) => {
    const [delivery] = (await lockOpenReturn(id, requester, t)).sentDeliveries;
    if (delivery?.status === 'received') throw new ConflictError(`Sebagian barang penggantinya sudah diterima customer lewat ${delivery.do_no}. Kirim sisanya`);
    if (delivery) throw new ConflictError(`Batalkan DO penggantinya dulu: ${delivery.do_no}`);
    await updateReturnOrder(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
    return readReturnView(id, requester, t);
  });
};
