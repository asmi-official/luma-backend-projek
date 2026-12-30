import { literal, Op, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import type { JwtPayload } from '../../utils/jwt';
import { branchScope, resolveOwnerId } from '../access/service';
import { payableTotal, remainingBill } from '../sales-orders/bill';
import type SalesOrder from '../sales-orders/model';
import { findAllSalesOrders, searchCondition } from '../sales-orders/repository';
import { sumOrderNotes } from './repository';
import type { OrderChoiceQuery } from './types';

/** Sama dengan isCreditable di prepare.ts: invoice-nya sudah disetujui customer, lunas maupun belum */
const CREDITABLE: WhereOptions = {
  status: ['confirmed', 'paid', 'sent'],
  written_off_at: null,
  is_test: false,
  [Op.or]: [{ payment_term: 'full' }, { approved_at: { [Op.ne]: null } }],
};

const toChoice = async (order: SalesOrder, t: Parameters<typeof sumOrderNotes>[2]) => {
  const { id, so_no, buyer_name, contact_name, contact_phone, created_at, paid_at, items } = order;
  return {
    id,
    so_no,
    buyer_name,
    contact_name,
    contact_phone,
    created_at,
    paid_at,
    total: payableTotal(order),
    remaining: remainingBill(order),
    // paling banyak nilai SO-nya, dikurangi credit note lain yang tidak batal
    room: Math.max(0, payableTotal(order) - (await sumOrderNotes(id, null, t))),
    items: items.filter(({ is_bonus }) => !is_bonus).map(({ id: item_id, product_name, unit, quantity, price }) => ({ item_id, name: product_name, unit, quantity, price: Number(price) })),
  };
};

/** SO yang bisa diberi credit note. SO yang batal atau belum disetujui customer tidak muncul */
export const getOrderChoicesService = (requester: JwtPayload, { company_id, search }: OrderChoiceQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t), CREDITABLE];
    if (search?.trim()) conditions.push(searchCondition(search.trim()));
    // SO yang nilainya sudah habis diberi credit note tidak perlu dipilih lagi
    conditions.push(literal(`ROUND("SalesOrder"."total") > (SELECT COALESCE(SUM(c.amount), 0) FROM credit_notes c WHERE c.sales_order_id = "SalesOrder"."id" AND c.status <> 'cancelled')`));
    const { rows, count } = await findAllSalesOrders({ [Op.and]: conditions }, undefined, page, limit, t);
    const choices = [];
    for (const order of rows) choices.push(await toChoice(order, t));
    return { rows: choices, count };
  });
