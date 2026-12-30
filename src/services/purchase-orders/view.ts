import { toBonusView } from '../bonus-shares/balance';
import { toPaymentView } from '../purchase-payments/view';
import { receivedValue, summarizeBill } from './bill';
import { sumReceived } from './goods';
import type PurchaseOrder from './model';

export const toView = (order: PurchaseOrder) => {
  const received = sumReceived(order);
  const { owner_id: _owner, check_code: _code, created_by: _created, updated_by: _updated, last_reminded_on: _reminded, shares: _shares, ...rest } = order.toJSON() as unknown as PurchaseOrder;
  return {
    ...rest,
    items: order.items.map(({ id, name, unit, pack_unit, pack_size, quantity, price, is_bonus }) => ({ id, name, unit, pack_unit, pack_size, quantity, price, is_bonus, received: received.get(id) ?? 0 })),
    payments: order.payments.map(toPaymentView),
    /** payable = yang harus atau sudah dibayar ke supplier, sebelum uang kembali */
    ...summarizeBill(order),
    bonus: toBonusView(order),
    received_value: receivedValue(order),
  };
};

export type PurchaseOrderView = ReturnType<typeof toView>;
