import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { formatQuantity } from '../../utils/quantity';
import { rupiah } from '../../utils/pdf';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { findBulkSellers } from '../company/business-type';
import Company from '../company/model';
import { signerName } from '../delivery-orders/lock';
import { lockOwnPurchaseOrder, readOwnPurchaseOrder } from '../purchase-orders/lock';
import type PurchaseOrder from '../purchase-orders/model';
import { getPurchaseOrderService } from '../purchase-orders/service';
import SalesOrderItem from '../sales-order-items/model';
import { isTransferToCheck, remainingBill } from '../sales-orders/bill';
import type SalesOrder from '../sales-orders/model';
import { updateSalesOrder } from '../sales-orders/repository';
import { describeStatus, lockFullOrder } from '../sales-orders/service';
import { closeOrderPayments } from '../transactions/service';
import { parsePhone } from '../transactions/validation';
import { isActive, readBonusBalance } from './balance';
import type BonusShare from './model';
import { attachShares } from './order';
import { bonusReportFileName, renderBonusReport } from './report';
import { createShares, findWaitingShares, updateShare } from './repository';
import type { ShareBonusInput, WaitingShareQuery } from './types';
import { parseShare } from './validation';

const PAYMENT_CLOSED = 'Potongan Sales Order berubah';

const assertEnough = (order: PurchaseOrder, quantities: Map<string, number>, amount: number): void => {
  const { items, discount } = readBonusBalance(order);
  for (const [id, quantity] of quantities) {
    const item = items.find(({ item_id }) => item_id === id);
    if (!item) throw new ConflictError('Barang ini bukan bonus di PO ini');
    if (quantity > item.rest) throw new ConflictError(`Bonus ${item.name} yang belum dibagikan tinggal ${formatQuantity(item.rest)} ${item.unit}`);
  }
  if (amount > discount.rest) throw new ConflictError(`Potongan yang belum dibagikan tinggal ${rupiah(discount.rest)}`);
};

const assertSellsBulk = async (company_id: string, t: Transaction): Promise<void> => {
  const branch = await Company.findByPk(company_id, { transaction: t });
  if (!branch || (await findBulkSellers([branch], t)).length === 0) throw new ConflictError('Cabang ini belum menerima Sales Order, jadi bonusnya tetap milik sendiri');
};

/** Total yang sudah dibayar atau sedang dicek tidak boleh berubah */
const assertDiscountable = (order: SalesOrder): void => {
  if (order.paid_at || order.written_off_at) throw new ConflictError(`${order.so_no} sudah lunas atau ditutup. Berikan potongannya ke customer, supaya dipakai di SO berikutnya`);
  if (isTransferToCheck(order)) throw new ConflictError(`Ada bukti transfer ${order.so_no} yang belum dicek. Cek dulu, lalu ubah potongannya`);
};

const changeDiscount = async (order: SalesOrder, change: number, updated_by: string, t: Transaction): Promise<void> => {
  assertDiscountable(order);
  if (change >= remainingBill(order)) throw new ConflictError(`Potongannya harus lebih kecil dari sisa tagihan ${order.so_no}, ${rupiah(remainingBill(order))}`);
  await updateSalesOrder(order.id, { discount_amount: Number(order.discount_amount) + change, total: Number(order.total) - change, updated_by }, t);
};

const lockTargetOrder = async (id: string, purchase: PurchaseOrder, requester: JwtPayload, t: Transaction): Promise<SalesOrder> => {
  const order = await lockFullOrder(id, requester, t);
  if (order.company_id !== purchase.company_id) throw new ConflictError('Sales Order ini milik cabang lain');
  if (order.status !== 'confirmed' && order.status !== 'paid') throw new ConflictError(`Pesanan ini ${describeStatus(order)}. Pilih SO lain, atau berikan ke customernya untuk SO berikutnya`);
  return order;
};

type Draft = Pick<ReturnType<typeof parseShare>, 'quantities' | 'amount'> & { customer_name: string; customer_phone: string };

const saveShares = async (purchase: PurchaseOrder, { quantities, amount, ...customer }: Draft, requester: JwtPayload, t: Transaction): Promise<BonusShare[]> => {
  const base = { ...customer, purchase_order_id: purchase.id, shared_by: await signerName(requester, t), owner_id: purchase.owner_id };
  return createShares(
    [
      ...[...quantities].map(([purchase_order_item_id, quantity]) => ({ ...base, purchase_order_item_id, quantity, amount: null })),
      ...(amount > 0 ? [{ ...base, purchase_order_item_id: null, quantity: null, amount }] : []),
    ],
    t
  );
};

/** Bonus dan potongan dari satu PO untuk satu SO, atau disimpan untuk SO customer itu berikutnya */
export const shareBonusService = async (purchase_order_id: string, input: ShareBonusInput | undefined, requester: JwtPayload) => {
  const { quantities, amount, target } = parseShare(input);
  const { sales_order_id } = target;
  if (sales_order_id && amount > 0) {
    // hanya SO milik sendiri; nomor VA lama tidak boleh dibayar dengan total sebelum dipotong
    assertDiscountable(await sequelize.transaction((t) => lockFullOrder(sales_order_id, requester, t)));
    await closeOrderPayments(sales_order_id, PAYMENT_CLOSED, requester.email);
  }
  await sequelize.transaction(async (t) => {
    const purchase = await lockOwnPurchaseOrder(purchase_order_id, requester, t);
    await assertSellsBulk(purchase.company_id, t);
    assertEnough(purchase, quantities, amount);
    if (!sales_order_id) {
      await saveShares(purchase, { quantities, amount, customer_name: target.customer_name!, customer_phone: target.customer_phone! }, requester, t);
      return;
    }
    const order = await lockTargetOrder(sales_order_id, purchase, requester, t);
    const shares = await saveShares(purchase, { quantities, amount, customer_name: order.buyer_name, customer_phone: order.contact_phone }, requester, t);
    const itemOf = new Map(purchase.items.map((item) => [item.id, item]));
    await attachShares(order.id, shares.map(({ id, quantity, purchase_order_item_id }) => ({ id, quantity, item: itemOf.get(purchase_order_item_id ?? '') ?? null })), order.owner_id, t);
    if (amount > 0) await changeDiscount(order, amount, requester.email, t);
  });
  return getPurchaseOrderService(purchase_order_id, requester);
};

/** Baris bonusnya keluar lagi dari SO, selama belum pernah masuk DO dan belum tercatat di penjualannya */
const detachGoods = async (order: SalesOrder, { sales_order_item_id, created_at }: BonusShare, t: Transaction): Promise<void> => {
  if (order.paid_at && created_at <= order.paid_at) throw new ConflictError(`${order.so_no} sudah lunas, jadi bonusnya tidak bisa ditarik`);
  const isUsed = [...order.deliveries, ...order.returns].some(({ items }) => items.some((item) => item.sales_order_item_id === sales_order_item_id));
  if (isUsed) throw new ConflictError(`Bonus ini sudah masuk surat jalan atau return ${order.so_no}, jadi tidak bisa ditarik`);
  await SalesOrderItem.destroy({ where: { id: sales_order_item_id! }, transaction: t });
};

const findOwnShare = (purchase: PurchaseOrder, id: string): BonusShare => {
  const share = purchase.shares.find((row) => row.id === id);
  if (!share) throw new NotFoundError('Pembagian bonus tidak ditemukan');
  if (!isActive(share)) throw new ConflictError('Bonus ini sudah ditarik, atau Sales Order-nya batal');
  return share;
};

/** Salah pilih: jatahnya kembali ke PO dan bisa dibagikan lagi */
export const cancelShareService = async (purchase_order_id: string, id: string, requester: JwtPayload) => {
  const seen = findOwnShare(await sequelize.transaction((t) => lockOwnPurchaseOrder(purchase_order_id, requester, t)), id);
  if (seen.sales_order_id && seen.amount) {
    assertDiscountable(await sequelize.transaction((t) => lockFullOrder(seen.sales_order_id!, requester, t)));
    await closeOrderPayments(seen.sales_order_id, PAYMENT_CLOSED, requester.email);
  }
  await sequelize.transaction(async (t) => {
    const share = findOwnShare(await lockOwnPurchaseOrder(purchase_order_id, requester, t), id);
    if (share.sales_order_id) {
      const order = await lockFullOrder(share.sales_order_id, requester, t);
      if (share.amount) await changeDiscount(order, -share.amount, requester.email, t);
      else await detachGoods(order, share, t);
    }
    await updateShare(id, { cancelled_at: new Date(), cancelled_by: await signerName(requester, t) }, t);
  });
  return getPurchaseOrderService(purchase_order_id, requester);
};

/** Jatah yang menunggu SO customer ini, untuk form Buat SO */
export const getWaitingSharesService = (requester: JwtPayload, { company_id, customer_phone }: WaitingShareQuery) => {
  const phone = parsePhone(customer_phone, 'customer_phone', 'Nomor WhatsApp');
  return sequelize.transaction(async (t) => {
    const { id, owner_id } = await resolveBranch(requester, await resolveOwnerId(requester, t), company_id, t);
    const shares = await findWaitingShares({ owner_id: owner_id!, company_id: id, customer_phone: phone }, t);
    return shares.map(({ id: share_id, item, quantity, amount, purchase_order }) => ({ id: share_id, name: item?.name ?? null, unit: item?.unit ?? null, quantity, amount, po_no: purchase_order.po_no }));
  });
};

/** Sama dengan yang dibuka supplier dari link PO-nya */
export const getBonusReportService = async (purchase_order_id: string, requester: JwtPayload) => {
  const order = await sequelize.transaction((t) => readOwnPurchaseOrder(purchase_order_id, requester, t));
  return { name: bonusReportFileName(order), content: await renderBonusReport(order) };
};
