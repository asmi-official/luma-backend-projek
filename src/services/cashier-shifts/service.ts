import { Op, Transaction, UniqueConstraintError } from 'sequelize';
import { assertBranchAccess, branchCondition, getAllowedMenus, resolveBranch, resolveOwnerId, type Requester as AccessRequester } from '../access/service';
import { findFlexParamIdsByName } from '../flex-params/repository';
import { notifyShiftDifference } from '../notifications/events';
import { CASH_VALUE_PARAM, getPaymentMethodNames, PAYMENT_METHOD_TYPE_PARAM } from '../payment-methods/service';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import type CashierShift from './model';
import { createShift, findOpenShift, findShiftById, findShifts, holdShift, lockShift, sumShiftSales, updateShift } from './repository';
import type { CloseShiftInput, OpenShiftInput } from './types';

/** Yang punya menu ini mengawasi kasir: melihat laporannya, dan menutup shift yang lupa ditutup */
export const SHIFT_REPORT_MENU = 'Riwayat Transaksi';

const NOT_FOUND = 'Kasir yang dibuka tidak ditemukan';
// batas aman NUMERIC(14,2)
const MAX_CASH = 999_999_999_999;
const MAX_NOTE = 255;

const parseCash = (value: unknown, field: string, label: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_CASH) {
    throw invalid(field, `${label} wajib diisi dengan angka bulat, boleh 0`);
  }
  return value;
};

const parseNote = (value: unknown): string | null => {
  const note = typeof value === 'string' ? value.trim() : '';
  if (note.length > MAX_NOTE) throw invalid('note', `Catatan maksimal ${MAX_NOTE} karakter`);
  return note || null;
};

/** Melengkapi shift dengan hitungan lacinya. `difference` negatif = uangnya kurang, null = belum ditutup */
const withReport = async (shifts: CashierShift[], t: Transaction) => {
  const cashMethodIds = await findFlexParamIdsByName(PAYMENT_METHOD_TYPE_PARAM, getPaymentMethodNames(CASH_VALUE_PARAM), t);
  const sales = new Map((await sumShiftSales(shifts.map((shift) => shift.id), cashMethodIds, t)).map((row) => [row.shift_id, row]));
  return shifts.map((shift) => {
    const { shift_id: _id, ...totals } = sales.get(shift.id)!;
    const expected_cash = Number(shift.opening_cash) + totals.cash_sales - totals.cash_refunds;
    return {
      ...shift.toJSON(),
      ...totals,
      expected_cash,
      difference: shift.closing_cash === null ? null : Number(shift.closing_cash) - expected_cash,
    };
  });
};

/** Tanpa hitungan laci, supaya kasir benar-benar menghitung uangnya dan tidak sekadar menyalin angkanya */
export const getCurrentShiftService = async (company_id: string | undefined, requester: AccessRequester, t: Transaction) => {
  const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), company_id, t);
  return findOpenShift(branch.id, requester.user_id, t);
};

export const openShiftService = async (input: OpenShiftInput | undefined, requester: AccessRequester, t: Transaction) => {
  const opening_cash = parseCash(input?.opening_cash, 'opening_cash', 'Modal di laci');
  const owner_id = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input?.company_id, t);
  try {
    const shift = await createShift({ opening_cash, company_id, owner_id, user_id: requester.user_id }, t);
    return await findShiftById(shift.id, t);
  } catch (err) {
    if (err instanceof UniqueConstraintError) throw new ConflictError('Kasir Anda di cabang ini masih buka. Tutup dulu sebelum membuka lagi');
    throw err;
  }
};

const assertCanClose = async (shift: CashierShift | null, requester: AccessRequester, t: Transaction): Promise<void> => {
  if (!shift || shift.owner_id !== (await resolveOwnerId(requester, t))) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, shift.company_id, t, NOT_FOUND);
  if (shift.user_id === requester.user_id) return;
  const menus = await getAllowedMenus(requester, t);
  if (menus && !menus.includes(SHIFT_REPORT_MENU)) throw new NotFoundError(NOT_FOUND);
};

export const closeShiftService = async (id: string, input: CloseShiftInput | undefined, requester: AccessRequester, t: Transaction) => {
  const closing_cash = parseCash(input?.closing_cash, 'closing_cash', 'Uang di laci');
  const note = parseNote(input?.note);
  const shift = await lockShift(assertUuid(id, 'id', 'Shift'), t);
  await assertCanClose(shift, requester, t);
  if (shift!.closed_at) throw new ConflictError('Kasir ini sudah ditutup');

  await updateShift(id, { closing_cash, note, closed_at: new Date(), closed_by: requester.user_id }, t);
  const closed = (await findShiftById(id, t))!;
  const [report] = await withReport([closed], t);
  if (report!.difference) await notifyShiftDifference(closed, report!.difference, t);
  return report!;
};

export const getShiftService = async (id: string, requester: AccessRequester, t: Transaction) => {
  const shift = await findShiftById(assertUuid(id, 'id', 'Shift'), t);
  if (!shift || shift.owner_id !== (await resolveOwnerId(requester, t))) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, shift.company_id, t, NOT_FOUND);
  const [report] = await withReport([shift], t);
  return report!;
};

export const getShiftsService = async (company_id: string | undefined, requester: AccessRequester, page: number, limit: number, t: Transaction) => {
  const conditions = [await branchCondition(requester, 'company_id', t), ...(company_id ? [{ company_id: assertUuid(company_id, 'company_id', 'Cabang') }] : [])];
  const { rows, count } = await findShifts({ owner_id: await resolveOwnerId(requester, t), [Op.and]: conditions }, page, limit, t);
  return { shifts: await withReport(rows, t), count };
};

/** Shift yang dipakai Kasir saat menjual; ditahan supaya uangnya pasti masuk ke hitungan sebelum ditutup */
export const holdOwnShift = async (id: unknown, company_id: string, requester: AccessRequester, t: Transaction): Promise<string | null> => {
  if (id === undefined || id === null) return null;
  const shift = await holdShift(assertUuid(id, 'shift_id', 'Shift'), t);
  if (!shift || shift.user_id !== requester.user_id || shift.company_id !== company_id) throw new NotFoundError(NOT_FOUND);
  if (shift.closed_at) throw new ConflictError('Kasir sudah ditutup. Buka kasir lagi sebelum menjual');
  return shift.id;
};
