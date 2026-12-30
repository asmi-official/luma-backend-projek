import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, getAllowedBranchIds, resolveOwnerId } from '../access/service';
import { getCustomerCreditService, setCustomerCreditService } from '../customer-credits/service';
import { daysPast } from '../payment-terms/terms';
import { findDeductions } from '../purchase-orders/deductions';
import { readOwnPurchaseOrder } from '../purchase-orders/lock';
import { toView } from '../purchase-orders/view';
import { parsePhone } from '../transactions/validation';
import { findCustomerHistory, findCustomers, findPayables, findReceivables, type DebtRow, type DebtScope } from './repository';
import { findOpenNotes, summarizeNotes } from './open-notes';

export type DebtQuery = { company_id?: string; search?: string };

const scopeOf = async (requester: JwtPayload, { company_id, search }: DebtQuery, t: Transaction): Promise<DebtScope> => {
  const owner_id = await resolveOwnerId(requester, t);
  if (company_id) await assertBranchAccess(requester, assertUuid(company_id, 'company_id', 'Cabang'), t);
  return { owner_id, company_ids: company_id ? [company_id] : await getAllowedBranchIds(requester, t), search: search?.trim() || undefined };
};

const withDays = (row: DebtRow) => ({ ...row, days_past: row.due_date && daysPast(row.due_date) });

const listDebts = (find: typeof findReceivables) => (requester: JwtPayload, query: DebtQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const { rows, ...rest } = await find(await scopeOf(requester, query, t), { page, limit, today: wibDate(new Date()) }, t);
    return { ...rest, rows: rows.map(withDays) };
  });

export const getReceivablesService = listDebts(findReceivables);

/** Seperti piutang, ditambah debit note yang masih bisa memotongnya, supaya tidak dibayar kelebihan */
export const getPayablesService = (requester: JwtPayload, query: DebtQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const { rows, ...rest } = await findPayables(await scopeOf(requester, query, t), { page, limit, today: wibDate(new Date()) }, t);
    const notes = await findOpenNotes(rows.map(({ id }) => id), t);
    return { ...rest, rows: rows.map((row) => ({ ...withDays(row), debit_note: summarizeNotes(notes.filter(({ order_id }) => order_id === row.id)) })) };
  });

/** Dibaca sebelum membayar: PO-nya, yang sudah memotong hutangnya, dan debit note yang masih terbuka */
export const getPayableService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    const order = toView(await readOwnPurchaseOrder(id, requester, t));
    return { order, deductions: await findDeductions(order.id, null, t), debit_notes: (await findOpenNotes([order.id], t)).map(({ order_id: _order, ...note }) => note) };
  });

export const getCustomersService = (requester: JwtPayload, { search }: DebtQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => findCustomers(await resolveOwnerId(requester, t), { search: search?.trim() || undefined }, { page, limit }, t));

const MAX_BILLS = 100;

/** Batas hutang berlaku di semua cabang, sedangkan daftar tagihannya hanya cabang yang boleh dibuka peminta */
export const getCustomerService = async (phone: string, requester: JwtPayload) => {
  const contact_phone = parsePhone(phone, 'phone', 'Nomor WhatsApp');
  const credit = await getCustomerCreditService(contact_phone, requester);
  return sequelize.transaction(async (t) => {
    const today = wibDate(new Date());
    const scope = await scopeOf(requester, {}, t);
    const { rows: [customer] } = await findCustomers(scope.owner_id, { phone: contact_phone }, { page: 1, limit: 1 }, t);
    if (!customer) throw new NotFoundError('Customer tidak ditemukan');
    const { rows } = await findReceivables({ ...scope, phone: contact_phone }, { page: 1, limit: MAX_BILLS, today }, t);
    return { ...credit, name: customer.name, bills: rows.map(withDays), history: await findCustomerHistory(scope.owner_id, contact_phone, today, t) };
  });
};

export const saveCustomerCreditService = async (phone: string, input: Parameters<typeof setCustomerCreditService>[1], requester: JwtPayload) => {
  await setCustomerCreditService(phone, input, requester);
  return getCustomerService(phone, requester);
};
