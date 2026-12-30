import path from 'node:path';
import sharp from 'sharp';
import { checkUrl, supplierPaymentUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { readDocumentFile } from '../documents/service';
import { deductionFacts, findDeductions, type Deduction } from '../purchase-orders/deductions';
import type PurchaseOrder from '../purchase-orders/model';
import { CONFIRM_DAYS } from './deadline';
import type PurchasePayment from './model';
import type { PurchasePaymentKind, PurchasePaymentState } from './model';

const MARKS: Record<PurchasePaymentState, Mark> = {
  waiting: { label: 'MENUNGGU SUPPLIER', tone: 'wait' },
  received: { label: 'DITERIMA SUPPLIER', tone: 'good' },
  denied: { label: 'BELUM DITERIMA', tone: 'bad' },
  cancelled: { label: 'DIBATALKAN', tone: 'bad' },
};
const TOTAL_LABEL: Record<PurchasePaymentKind, string> = { full: 'Total dibayar', deposit: 'DP dibayar', final: 'Pelunasan dibayar' };
const FILE_LABEL: Record<PurchasePaymentKind, string> = { full: 'LUNAS', deposit: 'DP', final: 'PELUNASAN' };
/** Cukup tajam untuk dibaca saat PDF-nya diperbesar */
const PHOTO_SIZE = 1200;

export const paymentFileName = ({ po_no }: Pick<PurchaseOrder, 'po_no'>, { kind, state }: PurchasePayment): string =>
  `Bukti-Bayar-${po_no.replace(/\//g, '-')}-${FILE_LABEL[kind]}${state === 'received' ? '-DITERIMA' : ''}.pdf`;

/** pdfkit hanya mengenal JPG dan PNG. Bukti berupa PDF, atau foto yang rusak, cukup lewat link-nya */
const readPhoto = async (proof_url: string): Promise<Buffer | null> => {
  const file = path.extname(proof_url) === '.pdf' ? null : readDocumentFile(proof_url);
  if (!file) return null;
  return sharp(file)
    .autoOrient()
    .resize(PHOTO_SIZE, PHOTO_SIZE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .toBuffer()
    .catch(() => null);
};

const buildSupplier = ({ supplier_name, supplier_contact }: PurchaseOrder, { state, is_auto_confirmed, received_at, received_by, denied_by, denied_at }: PurchasePayment): Signatory => {
  const base = { role: 'Supplier', party: supplier_name };
  if (is_auto_confirmed) return { ...base, mark: { label: 'OTOMATIS', tone: 'good' }, name: supplier_contact, note: `Tidak ada bantahan sampai ${writeTime(received_at!)}` };
  if (state === 'received') return { ...base, mark: { label: 'UANG DITERIMA', tone: 'good' }, name: received_by!, note: `${writeTime(received_at!)}, lewat link` };
  if (state === 'denied') return { ...base, mark: { label: 'BELUM DITERIMA', tone: 'bad' }, name: denied_by!, note: writeTime(denied_at!) };
  return { ...base, mark: { label: 'MENUNGGU', tone: 'wait' }, name: supplier_contact, note: 'Belum dicek' };
};

const buildClosing = ({ company, supplier_name }: PurchaseOrder, { state, is_auto_confirmed, cancel_reason }: PurchasePayment, deadline: Date | null): string => {
  if (state === 'cancelled') return `Pembayaran ini dibatalkan pembeli: ${cancel_reason}`;
  if (is_auto_confirmed) return `Dikonfirmasi otomatis karena ${supplier_name} tidak membantah dalam ${CONFIRM_DAYS} hari sejak bukti ini dikirim.`;
  if (state === 'received') return `${company.company_name} dan ${supplier_name} memegang dokumen yang sama.`;
  const official = 'Dokumen ini menjadi resmi setelah supplier memastikan uangnya diterima.';
  return state === 'waiting' && deadline ? `${official} Tanpa jawaban sampai batasnya, pembayaran ini ditutup otomatis dan uangnya dianggap sudah diterima supplier.` : official;
};

/** bill_total sudah dipotong, jadi potongannya ditulis supaya supplier tahu kenapa transfernya lebih kecil dari PO */
export const billFacts = ({ bill_total }: Pick<PurchasePayment, 'bill_total'>, deductions: Deduction[]): { label: string; value: string }[] => {
  const cut = deductions.reduce((sum, { amount }) => sum + amount, 0);
  if (cut === 0) return [{ label: 'Total PO', value: rupiah(bill_total) }];
  return [{ label: 'Nilai PO', value: rupiah(bill_total + cut) }, ...deductionFacts(deductions), { label: 'Yang harus dibayar', value: rupiah(bill_total) }];
};

const buildFacts = ({ bill_total, paid_total, state }: PurchasePayment, deadline: Date | null): OfficialDocument['facts'] => [
  { label: 'Sudah dibayar', value: rupiah(paid_total) },
  { label: 'Sisa', value: paid_total >= bill_total ? 'Tidak ada, sudah lunas' : rupiah(bill_total - paid_total) },
  ...(state === 'waiting' && deadline ? [{ label: 'Batas menjawab', value: `${CONFIRM_DAYS} hari, sampai ${writeTime(deadline)}` }] : []),
];

/** Bukti pembayaran PO untuk dipegang pembeli dan supplier, A4. deadline = batas supplier menjawab, yang di pengiriman pertama belum tersimpan */
export const renderPaymentDocument = async (order: PurchaseOrder, payment: PurchasePayment, deadline = payment.auto_confirm_at): Promise<Buffer> => {
  const { company } = order;
  const deductions = await findDeductions(order.id, payment.created_at);
  return renderOfficialDocument({
    title: 'BUKTI PEMBAYARAN',
    no: order.po_no,
    created_at: payment.created_at,
    status: payment.is_auto_confirmed ? { label: 'DIKONFIRMASI OTOMATIS', tone: 'good' } : MARKS[payment.state],
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: [
      { label: 'Dibayar kepada', name: order.supplier_name, lines: [`${order.supplier_contact}, ${order.supplier_phone}`] },
      { label: 'Ditransfer ke', name: `${order.bank_name} ${order.bank_account_no}`, lines: [`a.n. ${order.bank_account_name}`] },
    ],
    items: [],
    total: { label: TOTAL_LABEL[payment.kind], amount: payment.amount },
    facts: [...billFacts(payment, deductions), ...buildFacts(payment, deadline)],
    evidence: {
      title: `Bukti transfer, ${writeDay(new Date(payment.paid_date))}`,
      note: `Diunggah ${payment.recorded_by}, ${writeTime(payment.created_at)}`,
      photo: await readPhoto(payment.proof_url),
      link: supplierPaymentUrl(payment.id),
    },
    signatories: {
      title: 'Kedua pihak',
      both: [
        { role: 'Pembeli', party: company.company_name, mark: { label: 'SUDAH TRANSFER', tone: 'good' }, name: payment.recorded_by, note: writeTime(payment.created_at) },
        buildSupplier(order, payment),
      ],
    },
    check_url: payment.received_at ? checkUrl('bb', payment.check_code) : null,
    closing: buildClosing(order, payment, deadline),
  });
};
