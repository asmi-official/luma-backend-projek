/**
 * Hutang ke supplier per PO, untuk alias `o` dari purchase_orders. Sama dengan bill.ts: harga barang yang dipesan, atau yang datang
 * kalau sisanya sudah ditutup, dipotong potongan supplier (sudah termasuk di o.total),
 * return, dan uang yang sudah dibayar.
 */
const RECEIVED_VALUE = `(
  SELECT COALESCE(SUM(ROUND(r.quantity * i.price)), 0) FROM purchase_order_items i
  JOIN LATERAL (
    SELECT SUM(ri.quantity) AS quantity FROM purchase_receipt_items ri
    JOIN purchase_receipts pr ON pr.id = ri.purchase_receipt_id AND pr.return_order_id IS NULL
    WHERE ri.purchase_order_item_id = i.id
  ) r ON true
  WHERE i.purchase_order_id = o.id)`;

export const REMAINING_PAYABLE = `GREATEST(0, CASE WHEN o.closed_at IS NULL THEN o.total ELSE GREATEST(0, ${RECEIVED_VALUE} - o.discount_amount) END - o.credit_amount - COALESCE(o.paid_amount, 0))`;
export const PAYABLE = `o.paid_at IS NULL AND o.status <> 'cancelled'`;
