import type { Transaction } from 'sequelize';
import { NotFoundError } from '../../utils/app-error';
import { renderOfficialDocument, writeTime } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { formatQuantity, isUuid } from '../../utils/quantity';
import { findDeliveryOrders } from '../delivery-orders/repository';
import { findUsages } from '../trade-promo-usages/repository';
import { describeBenefit } from '../trade-promos/describe';
import type DebitNote from './model';

const readUsage = async (note: DebitNote, usage_id: string, t?: Transaction) => {
  const [usage] = note.promo && isUuid(usage_id) ? await findUsages({ id: usage_id, debit_note_id: note.id }, t) : [];
  if (!usage) throw new NotFoundError('Bukti tidak ditemukan');
  return usage;
};

/**
 * Bukti satu SO untuk supplier: barang apa, berapa, siapa, dan kapan diterima. Harga jual, nomor WhatsApp, dan alamat
 * customer tidak ikut; foto surat jalannya juga tidak, karena alamatnya terbaca di situ.
 */
export const buildProof = async (note: DebitNote, usage_id: string) => {
  const usage = await readUsage(note, usage_id);
  const { sales_order: order } = usage;
  const { company } = note;
  const promo = note.promo!;
  const deliveries = (await findDeliveryOrders(order.id)).filter(({ status, return_order_id }) => status === 'received' && !return_order_id).reverse();
  const content = await renderOfficialDocument({
    title: 'BUKTI PEMAKAIAN',
    no: order.so_no,
    created_at: order.created_at,
    status: { label: 'BARANG DITERIMA', tone: 'good' },
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: [
      { label: 'Customer', name: order.buyer_name, lines: [] },
      { label: 'Promo', name: promo.name, lines: [promo.promo_no] },
    ],
    items: [],
    table: {
      columns: [
        { label: 'Barang', share: 75 },
        { label: 'Jumlah', share: 25, align: 'right' },
      ],
      rows: order.items.map(({ product_name, quantity, unit }) => [product_name, `${formatQuantity(quantity)} ${unit}`]),
    },
    facts: [
      { label: 'Isi promo', value: describeBenefit(promo) },
      { label: 'Yang diklaim', value: promo.form === 'goods' ? `${formatQuantity(usage.claimed_quantity!)} ${promo.free_product!.unit} gratis` : `${rupiah(usage.claimed_amount!)} potongan` },
      ...deliveries.map(({ do_no, recipient_name, received_at }) => ({ label: 'Surat jalan', value: `${do_no}, diterima ${recipient_name} ${writeDay(received_at!)}` })),
    ],
    check_url: null,
    closing: `Dicetak dari catatan ${company.company_name} di Luma, ${writeTime(new Date())}. Harga jual tidak ditampilkan.`,
  });
  return { name: `Bukti-${order.so_no.replace(/\//g, '-')}.pdf`, content };
};
