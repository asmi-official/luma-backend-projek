import { findCompanyById } from '../company/repository';
import type { DocumentCheck } from '../document-checks/types';
import { describeTerms } from '../payment-terms/terms';
import { transferredAmount } from './bill';
import { billFacts } from './invoice';
import type SalesOrder from './model';
import { findSalesOrders } from './repository';

const describe = (order: SalesOrder): Pick<DocumentCheck, 'state' | 'status'> => {
  const { status, paid_at } = order;
  if (status === 'cancelled' || status === 'rejected') return { state: 'cancelled', status: 'sudah dibatalkan' };
  if (paid_at) return { state: 'official', status: 'tercatat lunas' };
  // DP yang masuk atau Tempo yang disetujui sudah mengikat kedua pihak, walau belum lunas
  if (status === 'paid' || status === 'sent') return { state: 'official', status: `berjalan, ${transferredAmount(order) > 0 ? 'dibayar sebagian' : 'belum dibayar'}` };
  return { state: 'pending', status: transferredAmount(order) > 0 ? 'dibayar sebagian' : 'belum dibayar' };
};

/** Invoice seperti yang tersimpan, untuk yang memindai QR-nya */
export const checkSalesOrder = async (check_code: string): Promise<DocumentCheck | null> => {
  const [order] = await findSalesOrders({ check_code });
  // belum diterima penjual = belum pernah ada invoicenya
  if (!order?.confirmed_at) return null;
  const branch = await findCompanyById(order.company_id);
  const issuer = branch?.company_name ?? '-';
  return {
    title: 'Invoice',
    no: order.so_no,
    ...describe(order),
    issuer,
    facts: [
      { label: 'Penjual', value: issuer },
      { label: 'Customer', value: order.buyer_name },
      ...(order.customer_po_no ? [{ label: 'Nomor PO customer', value: order.customer_po_no }] : []),
      ...(order.payment_term === 'full' ? [] : [{ label: 'Cara bayar', value: describeTerms(order) }]),
      ...billFacts(order),
    ],
    items: order.items.map(({ product_name, quantity, unit, pack_unit, pack_size, price }) => ({ name: product_name, quantity, unit, pack_unit, pack_size, price: Number(price) })),
    total: { label: 'Total', amount: Number(order.total) },
    events: [
      { label: 'Diterbitkan', at: order.confirmed_at },
      ...(order.approved_at ? [{ label: 'Disetujui customer', at: order.approved_at }] : []),
      ...(order.paid_at ? [{ label: 'Dibayar', at: order.paid_at }] : []),
      ...(order.cancelled_at ? [{ label: 'Dibatalkan', at: order.cancelled_at }] : []),
    ],
  };
};
