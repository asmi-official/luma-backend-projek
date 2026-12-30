import { toPaymentView } from '../purchase-payments/view';
import { summarizeBill } from './bill';
import { receivedLines, sumReceived } from './goods';
import type PurchaseOrder from './model';
import { sumLines } from './validation';

export const toView = (order: PurchaseOrder) => {
  const received = sumReceived(order);
  const { owner_id: _owner, check_code: _code, created_by: _created, updated_by: _updated, last_reminded_on: _reminded, ...rest } = order.toJSON() as unknown as PurchaseOrder;
  return {
    ...rest,
    items: order.items.map(({ id, name, unit, pack_unit, pack_size, quantity, price }) => ({ id, name, unit, pack_unit, pack_size, quantity, price, received: received.get(id) ?? 0 })),
    payments: order.payments.map(toPaymentView),
    /** payable = yang harus atau sudah dibayar ke supplier, sebelum uang kembali */
    ...summarizeBill(order),
    received_value: sumLines(receivedLines(order)),
  };
};

export type PurchaseOrderView = ReturnType<typeof toView>;
