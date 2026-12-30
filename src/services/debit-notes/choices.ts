import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import type { JwtPayload } from '../../utils/jwt';
import { toPackPrice } from '../../utils/pack';
import { assertUuid } from '../../utils/quantity';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { findClaimableGoods, type ClaimableGoods } from '../debit-note-items/repository';
import { findAgreement } from '../supplier-agreements/repository';
import { findClaimedCosts, findCostChoices } from './sources/cost-repository';

type ChoiceQuery = { company_id?: string; search?: string; order_id?: string; note_id?: string; supplier_agreement_id?: string };

const readBranchId = async (requester: JwtPayload, company_id: string | undefined, t: Transaction): Promise<string> =>
  (await resolveBranch(requester, await resolveOwnerId(requester, t), assertUuid(company_id, 'company_id', 'Cabang'), t)).id;

const optionalId = (value: string | undefined, field: string, label: string): string | null => (value ? assertUuid(value, field, label) : null);

const toItem = ({ item_id, name, unit, pack_unit, pack_size, billed_price, agreed_price, agreement_no, received, refunded, quantity }: ClaimableGoods) => {
  const shown = (price: number) => (pack_size ? toPackPrice(price, pack_size) : price);
  return {
    item_id, name, unit, pack_unit, pack_size, received, refunded, quantity, agreement_no,
    /** Per satuan yang dibeli: per karton kalau PO-nya per karton */
    billed_price: shown(billed_price),
    agreed_price: agreed_price === null ? null : shown(agreed_price),
    difference: agreed_price === null ? 0 : Math.max(0, Math.round(quantity * (billed_price - agreed_price))),
  };
};

/** PO yang barangnya bisa ditagih salah harga. Yang lebih mahal dari kesepakatan di atas */
export const getPriceChoicesService = (requester: JwtPayload, { company_id, search, order_id, note_id }: ChoiceQuery) =>
  sequelize.transaction(async (t) => {
    const scope = { company_ids: [await readBranchId(requester, company_id, t)], search: search?.trim(), except: optionalId(note_id, 'note_id', 'Debit Note') };
    const goods = await findClaimableGoods({ ...scope, ...(order_id && { order_ids: [assertUuid(order_id, 'order_id', 'Purchase Order')] }) }, {}, t);
    return [...new Set(goods.map((row) => row.order_id))].map((key) => {
      const rows = goods.filter((row) => row.order_id === key);
      const { order_id: id, po_no, supplier_name, ordered_at } = rows[0]!;
      const items = rows.map(toItem);
      return { id, po_no, supplier_name, ordered_at, difference: items.reduce((sum, { difference }) => sum + difference, 0), items };
    });
  });

/** PO dan Pengeluaran untuk form biaya. rest = sisa batas kesepakatannya di PO itu, null = tanpa batas */
export const getCostChoicesService = (requester: JwtPayload, { company_id, supplier_agreement_id, note_id }: ChoiceQuery) =>
  sequelize.transaction(async (t) => {
    const branch_id = await readBranchId(requester, company_id, t);
    const agreement_id = optionalId(supplier_agreement_id, 'supplier_agreement_id', 'Kesepakatan');
    const except = optionalId(note_id, 'note_id', 'Debit Note');
    const agreement = agreement_id ? await findAgreement({ id: agreement_id, company_id: branch_id, kind: 'cost' }, t) : null;
    const { orders, expenses } = await findCostChoices(branch_id, agreement?.supplier_id ?? null, except, t);
    const claimed = agreement ? await findClaimedCosts(agreement.id, orders.map(({ id }) => id), t, except) : new Map<string, number>();
    const max = agreement?.max_amount ?? null;
    return {
      orders: orders.map((order) => ({ ...order, rest: max === null ? null : Math.max(0, max - (claimed.get(order.id) ?? 0)) })),
      expenses: agreement ? expenses.filter(({ purchase_date }) => purchase_date >= agreement.starts_on && purchase_date <= agreement.ends_on) : expenses,
    };
  });
