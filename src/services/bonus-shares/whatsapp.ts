import { sendWhatsappFile } from '../../clients/whatsapp';
import { supplierOrderUrl } from '../../utils/document-check';
import { findPurchaseOrder } from '../purchase-orders/repository';
import { bonusReportFileName, renderBonusReport, toBonusReport } from './report';

/** Ringkasan mingguan untuk supplier. Pembagian yang ditarik sebelum terkirim membuat laporannya bisa kosong */
export const sendBonusReport = async (purchase_order_id: string, today: string): Promise<void> => {
  const order = (await findPurchaseOrder({ id: purchase_order_id }))!;
  if (!process.env.WHATSAPP_GATEWAY_URL || toBonusReport(order).length === 0) return;
  const link = supplierOrderUrl(order.id);
  await sendWhatsappFile(order.owner_id, {
    phone: order.supplier_phone,
    content: await renderBonusReport(order),
    name: bonusReportFileName(order),
    type: 'application/pdf',
    caption: `Halo ${order.supplier_contact}, ini laporan pembagian bonus dari *${order.po_no}* oleh *${order.company.company_name}* ke customer.${link ? ` Laporan terbarunya selalu bisa dibuka di sini: ${link}` : ''}`,
    key: `bonus-report-${order.id}-${today}`,
  });
};
