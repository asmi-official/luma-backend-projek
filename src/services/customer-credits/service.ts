import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, ForbiddenError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { rupiah } from '../../utils/pdf';
import { resolveOwnerId } from '../access/service';
import { depositOf, isOnCredit, parseTempoDays, type PaymentTerms } from '../payment-terms/terms';
import { requireText } from '../sales-orders/validation';
import { parsePhone } from '../transactions/validation';
import { OWNER_ROLE } from '../users/model';
import { findCustomerCredit, saveCustomerCredit, sumCreditUsed } from './repository';

/** Memberi hutang, menambah waktu, dan menghapus tagihan adalah keputusan pemilik usaha, bukan karyawan */
export const assertOwner = ({ role }: Pick<JwtPayload, 'role'>, action: string): void => {
  if (role !== OWNER_ROLE) throw new ForbiddenError(`Hanya Owner yang dapat ${action}`);
};

const readCredit = async (owner_id: string, phone: string, except_id: string | null, t: Transaction, options?: { lock: boolean }) => {
  const credit = await findCustomerCredit(owner_id, phone, t, options);
  const credit_limit = Number(credit?.credit_limit ?? 0);
  const used = await sumCreditUsed(owner_id, phone, except_id, t);
  return { phone, credit_limit, tempo_days: credit?.tempo_days ?? null, used, available: Math.max(0, credit_limit - used) };
};

export type CreditView = Awaited<ReturnType<typeof readCredit>>;

type Customer = { id?: string; owner_id: string; contact_phone: string };

/** Barisnya dikunci, supaya dua SO yang dibuat bersamaan tidak memakai sisa batas yang sama */
export const assertWithinCredit = async ({ id = '', owner_id, contact_phone }: Customer, terms: PaymentTerms, total: number, t: Transaction): Promise<void> => {
  if (!isOnCredit(terms)) return;
  const { credit_limit, available } = await readCredit(owner_id, contact_phone, id || null, t, { lock: true });
  if (credit_limit === 0) throw new ConflictError('Customer ini belum boleh berhutang. Owner bisa memberi batas hutang di menu Hutang Piutang');
  const debt = total - depositOf(terms);
  if (debt > available) throw new ConflictError(`Melebihi batas hutang customer ini. Hutang pesanan ini ${rupiah(debt)}, sisa batasnya ${rupiah(available)}`);
};

/** Untuk form Sales Order: boleh berhutang berapa lagi */
export const getCustomerCreditService = (phone: unknown, requester: JwtPayload) => {
  const contact_phone = parsePhone(phone as string, 'phone', 'Nomor WhatsApp');
  return sequelize.transaction(async (t) => readCredit(await resolveOwnerId(requester, t), contact_phone, null, t));
};

const MAX_LIMIT = 1e12;

const parseLimit = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_LIMIT) throw invalid('credit_limit', 'Batas hutang wajib diisi dalam rupiah');
  return value;
};

/** 0 = tidak boleh berhutang lagi; tagihan yang sudah berjalan tidak berubah */
export const setCustomerCreditService = async (phone: string, input: { customer_name?: unknown; credit_limit?: unknown; tempo_days?: unknown } | undefined, requester: JwtPayload) => {
  assertOwner(requester, 'mengatur batas hutang');
  const contact_phone = parsePhone(phone, 'phone', 'Nomor WhatsApp');
  const customer_name = requireText(input?.customer_name, 'customer_name', 'Nama customer', 150);
  const credit_limit = parseLimit(input?.credit_limit);
  const tempo_days = parseTempoDays(input?.tempo_days);
  return sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    await saveCustomerCredit({ owner_id, phone: contact_phone, customer_name, credit_limit, tempo_days, updated_by: requester.email }, t);
    return readCredit(owner_id, contact_phone, null, t);
  });
};
