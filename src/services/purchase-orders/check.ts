import type { DocumentCheck } from '../document-checks/types';
import type PurchaseOrder from './model';
import { findPurchaseOrder } from './repository';

const describe = ({ status, approved_at }: PurchaseOrder): Pick<DocumentCheck, 'state' | 'status'> => {
  if (status === 'cancelled') return { state: 'cancelled', status: 'sudah dibatalkan' };
  return approved_at ? { state: 'official', status: 'tercatat resmi' } : { state: 'pending', status: 'menunggu supplier' };
};

/** Cukup untuk mencocokkan 4 angka terakhirnya, tetapi tidak untuk disalin */
const maskAccount = (account: string): string => `******${account.slice(-4)}`;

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
      { label: 'Rekening', value: `${order.bank_name} ${maskAccount(order.bank_account_no)}` },
    ],
    items: order.items.map(({ name, quantity, unit, price }) => ({ name, quantity, unit, price })),
    total: { label: 'Total', amount: order.total },
    events: [
      { label: 'Disetujui pembeli', at: order.created_at },
      ...(order.approved_at ? [{ label: 'Disetujui supplier', at: order.approved_at }] : []),
      ...(order.cancelled_at ? [{ label: 'Dibatalkan', at: order.cancelled_at }] : []),
    ],
  };
};
