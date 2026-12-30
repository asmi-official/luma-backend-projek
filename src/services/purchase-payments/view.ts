import type PurchasePayment from './model';
import type { PurchasePaymentKind } from './model';

/** Sebutan pembayarannya di tengah kalimat */
export const PAYMENT_LABEL: Record<PurchasePaymentKind, string> = { full: 'pembayaran penuh', deposit: 'DP', final: 'pelunasan' };

export const toPaymentView = (payment: PurchasePayment) => {
  const { owner_id: _owner, check_code: _code, purchase_order_id: _order, reminded_at: _reminded, ...rest } = payment.toJSON();
  return { ...rest, state: payment.state, is_auto_confirmed: payment.is_auto_confirmed };
};
