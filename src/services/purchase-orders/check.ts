import type { DocumentCheck } from '../document-checks/types';
import { maskAccount } from '../../utils/document-check';
import { rupiah } from '../../utils/pdf';
import { describeTerms } from '../payment-terms/terms';
import type PurchaseOrder from './model';
import { toDocumentItems } from './note';
import { findPurchaseOrder } from './repository';

const describe = ({ status, approved_at }: PurchaseOrder): Pick<DocumentCheck, 'state' | 'status'> => {
  if (status === 'cancelled') return { state: 'cancelled', status: 'sudah dibatalkan' };
  return approved_at ? { state: 'official', status: 'tercatat resmi' } : { state: 'pending', status: 'menunggu supplier' };
};

/** PO seperti yang tersimpan, untuk yang memindai QR-nya */
export const checkPurchaseOrder = async (check_code: string): Promise<DocumentCheck | null> => {
  const order = await findPurchaseOrder({ check_code });
  if (!order) return null;
  const issuer = order.company.company_name;
  return {
    title: 'PO',
    no: order.po_no,
    ...describe(order),
    issuer,
    facts: [
      { label: 'Pembeli', value: issuer },
      { label: 'Supplier', value: order.supplier_name },
      ...(order.payment_term === 'full' ? [] : [{ label: 'Cara bayar', value: describeTerms(order) }]),
      ...(Number(order.discount_amount) > 0 ? [{ label: 'Potongan dari supplier', value: rupiah(Number(order.discount_amount)) }] : []),
      { label: 'Rekening', value: maskAccount(`${order.bank_name} ${order.bank_account_no}`) },
    ],
    items: toDocumentItems(order),
    total: { label: 'Total', amount: order.total },
    events: [
      { label: 'Disetujui pembeli', at: order.created_at },
      ...(order.approved_at ? [{ label: 'Disetujui supplier', at: order.approved_at }] : []),
      ...(order.cancelled_at ? [{ label: 'Dibatalkan', at: order.cancelled_at }] : []),
    ],
  };
};
