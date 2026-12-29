import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, getAllowedBranchIds, resolveOwnerId } from '../access/service';
import { getCustomerCreditService, setCustomerCreditService } from '../customer-credits/service';
import { daysPast } from '../payment-terms/terms';
import { parsePhone } from '../transactions/validation';
import { findCustomerHistory, findCustomers, findPayables, findReceivables, type DebtRow, type DebtScope } from './repository';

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
export const getPayablesService = listDebts(findPayables);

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
