/**
 * Tagihan SO yang belum lunas, satu baris per SO, untuk alias `o` dari sales_orders. Sama dengan bill.ts: harga dibulatkan ke
 * rupiah, dipotong return, lalu dikurangi uang yang sudah masuk. Dipakai batas hutang, menu Hutang Piutang, dan Dashboard.
 */
export const TRANSFERRED = `(SELECT COALESCE(SUM(x.amount), 0) FROM sales_order_transfers x WHERE x.sales_order_id = o.id)`;
export const REMAINING = `GREATEST(0, ROUND(o.total) - o.credit_amount - ${TRANSFERRED})`;

/** Belum lunas, dan barangnya boleh atau sudah dikerjakan. Pembayaran tes bukan uang asli */
export const RECEIVABLE = `o.payment_term <> 'full' AND o.paid_at IS NULL AND o.written_off_at IS NULL AND o.status IN ('paid', 'sent') AND NOT o.is_test AND ${REMAINING} > 0`;

/** DP dan Tempo yang sudah disepakati atau berjalan. SO Lunas yang belum dibayar bukan hutang, karena belum dikerjakan */
export const OPEN_BILL = `o.payment_term <> 'full' AND o.paid_at IS NULL AND o.written_off_at IS NULL AND o.status IN ('confirmed', 'paid', 'sent')`;

/** Yang memakai batas hutang: barangnya boleh keluar sebelum lunas. DP yang belum dibayar tidak ikut, karena barangnya belum jalan */
export const CREDIT_USED = `GREATEST(0, ROUND(o.total) - o.credit_amount - GREATEST(${TRANSFERRED}, COALESCE(o.deposit_amount, 0)))`;
export const ON_CREDIT = `${OPEN_BILL} AND o.balance_due = 'after_delivery'`;
