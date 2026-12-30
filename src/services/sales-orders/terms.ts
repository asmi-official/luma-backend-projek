import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, TooManyRequestsError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { hitRateLimit } from '../../utils/rate-limit';
import { assertWithinCredit } from '../customer-credits/service';
import { notifyTermsAnswer } from '../notifications/events';
import type { PaymentTermsInput } from '../payment-terms/terms';
import { startHold } from '../trade-promos/hold';
import { closeOrderPayments } from '../transactions/service';
import { needsApproval, payableTotal, termsKey } from './bill';
import { sendOrderInvoice } from './delivery';
import type SalesOrder from './model';
import { lockSalesOrder, updateSalesOrder } from './repository';
import { assertMovable, getSalesOrderService, lockFullOrder } from './service';
import { parseOrderTerms, requireText } from './validation';

const ANSWERS_PER_MINUTE = 5;
const CUSTOMER = 'pelanggan';

const assertChangeable = (order: SalesOrder): void => {
  assertMovable(order.status, 'confirmed');
  if (order.transfers.length > 0) throw new ConflictError('Sudah ada uang yang masuk, jadi cara bayarnya tidak bisa diubah');
  if (order.transfer_proof_url && !order.transfer_reject_reason) throw new ConflictError('Ada bukti transfer yang belum dicek. Cek dulu uangnya');
};

/** Syarat baru harus disetujui customer lagi */
export const changeTermsService = async (id: string, input: (PaymentTermsInput & { deposit_refundable?: unknown }) | undefined, requester: JwtPayload) => {
  assertChangeable(await sequelize.transaction((t) => lockFullOrder(id, requester, t)));
  // nomor VA yang masih terbuka dibuat untuk nominal syarat yang lama
  await closeOrderPayments(id, 'Cara bayar diubah', requester.email);
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    assertChangeable(order);
    const total = payableTotal(order);
    const terms = parseOrderTerms(input, total);
    await assertWithinCredit(order, terms, total, t);
    await updateSalesOrder(id, { ...terms, approved_at: null, approved_by: null, change_request: null, change_requested_at: null, updated_by: requester.email }, t);
    await startHold(id, terms.payment_term, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

/** Jawaban dari link tagihan. Dikunci, supaya tidak menyetujui syarat yang baru saja diganti penjual */
const answer = async (id: string, save: (order: SalesOrder, t: Transaction) => Promise<void>): Promise<void> => {
  const wait = hitRateLimit(`sales-terms:${id}`, ANSWERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
  await sequelize.transaction(async (t) => {
    const order = (await lockSalesOrder(id, t))!;
    if (!needsApproval(order)) throw new ConflictError('Pesanan ini tidak menunggu persetujuan. Muat ulang halamannya');
    await save(order, t);
  });
};

/** Tempo langsung bisa dikerjakan; DP menunggu uangnya */
export const approveTerms = async (id: string, input: { name?: unknown; terms_key?: unknown } | undefined): Promise<void> => {
  const approved_by = requireText(input?.name, 'name', 'Nama', 100);
  await answer(id, async (order, t) => {
    if (input?.terms_key !== termsKey(order)) throw new ConflictError('Syaratnya baru saja diubah penjual. Muat ulang halamannya lalu cek lagi');
    const now = new Date();
    const started = order.payment_term === 'tempo' ? { status: 'paid' as const, started_at: now } : {};
    await updateSalesOrder(id, { approved_at: now, approved_by, change_request: null, change_requested_at: null, ...started, updated_by: CUSTOMER }, t);
    await notifyTermsAnswer(order, null, t);
  });
  await sendOrderInvoice(id);
};

export const requestTermsChange = async (id: string, input: { change?: unknown } | undefined): Promise<void> => {
  const change_request = requireText(input?.change, 'change', 'Yang perlu diubah', 500);
  await answer(id, async (order, t) => {
    await updateSalesOrder(id, { change_request, change_requested_at: new Date(), updated_by: CUSTOMER }, t);
    await notifyTermsAnswer(order, change_request, t);
  });
};
