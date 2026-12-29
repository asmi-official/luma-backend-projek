import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { wibDate } from '../../utils/time';
import { describeHolds } from '../customer-credits/hold';
import { findCustomerCredit } from '../customer-credits/repository';
import { assertOwner } from '../customer-credits/service';
import { signerName } from '../delivery-orders/lock';
import { closeOrderPayments } from '../transactions/service';
import { isOpenBill, isTransferToCheck, transferredAmount } from './bill';
import { sendOrderInvoice } from './delivery';
import type SalesOrder from './model';
import { updateSalesOrder } from './repository';
import { getSalesOrderService, lockFullOrder } from './service';
import { parseReason } from './validation';

const assertDelivered = (order: SalesOrder): void => {
  if (!isOpenBill(order) || order.status !== 'sent') throw new ConflictError('Hanya untuk pesanan yang semua barangnya sudah diterima dan belum lunas');
};

const parseNewDueDate = (value: unknown, current: string): string => {
  const date = typeof value === 'string' ? value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date) throw invalid('due_date', 'Tanggal jatuh tempo tidak valid');
  if (date <= current || date < wibDate(new Date())) throw invalid('due_date', 'Jatuh tempo baru harus sesudah yang sekarang dan belum lewat');
  return date;
};

/** Beri Waktu: jatuh tempo mundur, dan customer dikabari tanggal barunya */
export const extendDueDateService = async (id: string, input: { due_date?: unknown; reason?: unknown } | undefined, requester: JwtPayload) => {
  assertOwner(requester, 'mengubah jatuh tempo');
  const reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    assertDelivered(order);
    const from = order.due_date!;
    const due_date = parseNewDueDate(input?.due_date, from);
    const entry = { from, to: due_date, reason, by: await signerName(requester, t), at: new Date().toISOString() };
    await updateSalesOrder(id, { due_date, due_history: [...order.due_history, entry], last_reminded_on: null, updated_by: requester.email }, t);
  });
  await sendOrderInvoice(id);
  return getSalesOrderService(id, requester);
};

/** Tidak Bisa Ditagih: bukan penjualan. Uang yang sempat masuk tetap tercatat, dan customer tidak boleh berhutang lagi */
export const writeOffService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  assertOwner(requester, 'menghapus tagihan');
  const written_off_reason = parseReason(input?.reason);
  assertDelivered(await sequelize.transaction((t) => lockFullOrder(id, requester, t)));
  await closeOrderPayments(id, 'Tagihan ditutup penjual', requester.email);
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    assertDelivered(order);
    if (isTransferToCheck(order)) throw new ConflictError('Ada bukti transfer yang belum dicek. Cek dulu uangnya');
    await updateSalesOrder(
      id,
      { written_off_at: new Date(), written_off_by: await signerName(requester, t), written_off_reason, deposit_forfeited: transferredAmount(order) || null, updated_by: requester.email },
      t
    );
    const credit = await findCustomerCredit(order.owner_id, order.contact_phone, t, { lock: true });
    await credit?.update({ credit_limit: 0, updated_by: requester.email }, { transaction: t });
  });
  return getSalesOrderService(id, requester);
};

/** Tetap kirim SO ini walau customer punya tagihan lain yang telat */
export const allowShippingService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  assertOwner(requester, 'mengizinkan kirim');
  const ship_override_reason = parseReason(input?.reason);
  await sequelize.transaction(async (t) => {
    const order = await lockFullOrder(id, requester, t);
    if (!(await describeHolds([order], t)).has(id)) throw new ConflictError('DO untuk pesanan ini tidak sedang ditahan');
    await updateSalesOrder(id, { ship_override_at: new Date(), ship_override_by: await signerName(requester, t), ship_override_reason, updated_by: requester.email }, t);
  });
  return getSalesOrderService(id, requester);
};
