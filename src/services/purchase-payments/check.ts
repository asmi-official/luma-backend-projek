import { maskAccount } from '../../utils/document-check';
import { writeDay } from '../../utils/pdf';
import type { DocumentCheck } from '../document-checks/types';
import { findDeductions } from '../purchase-orders/deductions';
import { findPurchaseOrder } from '../purchase-orders/repository';
import { billFacts } from './document';
import type { PurchasePaymentState } from './model';
import { findPurchasePayment } from './repository';

const STATES: Record<PurchasePaymentState, Pick<DocumentCheck, 'state' | 'status'>> = {
  waiting: { state: 'pending', status: 'menunggu supplier' },
  received: { state: 'official', status: 'uangnya sudah diterima supplier' },
  denied: { state: 'pending', status: 'uangnya belum diterima supplier' },
  cancelled: { state: 'cancelled', status: 'sudah dibatalkan' },
};

/** Bukti pembayaran seperti yang tersimpan, untuk yang memindai QR-nya. Foto buktinya tidak ikut karena memuat rekening */
export const checkPurchasePayment = async (check_code: string): Promise<DocumentCheck | null> => {
  const payment = await findPurchasePayment({ check_code });
  if (!payment) return null;
  const order = (await findPurchaseOrder({ id: payment.purchase_order_id }))!;
  const issuer = order.company.company_name;
  return {
    title: 'Bukti pembayaran',
    no: order.po_no,
    ...STATES[payment.state],
    ...(payment.is_auto_confirmed && { status: 'dikonfirmasi otomatis' }),
    issuer,
    facts: [
      { label: 'Pembeli', value: issuer },
      { label: 'Supplier', value: order.supplier_name },
      { label: 'Rekening', value: maskAccount(`${order.bank_name} ${order.bank_account_no}`) },
      { label: 'Tanggal transfer', value: writeDay(new Date(payment.paid_date)) },
      ...billFacts(payment, await findDeductions(order.id, payment.created_at)),
    ],
    items: [],
    total: { label: 'Dibayar', amount: payment.amount },
    events: [
      { label: 'Dicatat pembeli', at: payment.created_at },
      ...(payment.received_at ? [{ label: payment.is_auto_confirmed ? 'Dikonfirmasi otomatis' : 'Diterima supplier', at: payment.received_at }] : []),
      ...(payment.cancelled_at ? [{ label: 'Dibatalkan', at: payment.cancelled_at }] : []),
    ],
  };
};
