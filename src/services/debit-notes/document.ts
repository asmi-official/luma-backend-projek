import { checkUrl, supplierClaimUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import type DebitNotePayment from '../debit-note-payments/model';
import type { UsageView } from '../trade-promo-usages/claim';
import { lastProposal } from '../trade-promos/agreement';
import { writeDate } from '../trade-promos/describe';
import { usageTable } from '../trade-promos/document';
import { paidAmount, remainingAmount } from './bill';
import type DebitNote from './model';
import type { DebitNoteStatus } from './model';

const MARKS: Record<DebitNoteStatus, Mark> = {
  proposed: { label: 'USULAN, BELUM RESMI', tone: 'wait' },
  revising: { label: 'USULAN, BELUM RESMI', tone: 'wait' },
  open: { label: 'RESMI, BELUM LUNAS', tone: 'wait' },
  paid: { label: 'LUNAS', tone: 'good' },
  cancelled: { label: 'DIBATALKAN', tone: 'bad' },
};
const FILE_LABEL: Record<DebitNoteStatus, string> = { proposed: 'USULAN', revising: 'USULAN', open: 'RESMI', paid: 'LUNAS', cancelled: 'BATAL' };

export const noteFileName = ({ note_no, status }: DebitNote): string => `Debit-Note-${note_no.replace(/\//g, '-')}-${FILE_LABEL[status]}.pdf`;

/** "Transfer Rp450.000", "25 botol barang pengganti", atau "Potong tagihan PO/... Rp450.000" */
export const describeRepayment = ({ method, accepted_amount, amount, accepted_quantity, quantity, purchase_order }: DebitNotePayment, unit: string | undefined): string => {
  const money = rupiah(accepted_amount ?? amount);
  if (method === 'goods') return `Barang pengganti ${formatQuantity(accepted_quantity ?? quantity!)} ${unit}`;
  return method === 'transfer' ? `Transfer ${money}` : `Potong tagihan ${purchase_order!.po_no} ${money}`;
};

const paymentFacts = (note: DebitNote): OfficialDocument['facts'] => {
  const accepted = note.payments.filter(({ status }) => status === 'accepted');
  const remaining = remainingAmount(note);
  return [
    ...accepted.map((payment) => ({
      label: 'Diganti dengan',
      value: `${describeRepayment(payment, note.promo.free_product?.unit)}, dikirim ${payment.sent_by}, disetujui ${payment.decided_by} ${writeDay(payment.decided_at!)}`,
    })),
    ...(accepted.length > 0 ? [{ label: 'Sudah diganti', value: rupiah(paidAmount(note)) }] : []),
    ...(note.approved_at ? [{ label: 'Sisa', value: remaining === 0 ? 'Tidak ada, sudah lunas' : rupiah(remaining) }] : []),
  ];
};

const buildFacts = (note: DebitNote): OfficialDocument['facts'] => {
  const { promo, company, pay_by, status, quantity, unit_value, cancel_reason } = note;
  const link = supplierClaimUrl(note.id);
  const isOpen = status !== 'paid' && status !== 'cancelled';
  return [
    { label: 'Klaim untuk', value: `${promo.name}, ${promo.promo_no}` },
    { label: 'Promo disetujui', value: `${promo.approved_by}, ${writeDay(promo.approved_at!)}` },
    ...(quantity === null ? [] : [{ label: 'Barang gratis', value: `${formatQuantity(quantity)} ${promo.free_product!.unit} ${promo.free_product!.name}, ${rupiah(unit_value!)} per ${promo.free_product!.unit}` }]),
    ...paymentFacts(note),
    ...(isOpen && company.bank_account_no ? [{ label: 'Rekening', value: `${company.bank_name} ${company.bank_account_no} a.n. ${company.bank_account_name}` }] : []),
    ...(status === 'open' && pay_by ? [{ label: 'Diganti paling lambat', value: writeDate(pay_by) }] : []),
    // rekening di PDF bisa diedit orang lain; yang di link tidak
    ...(isOpen && link ? [{ label: 'Bukti dan jawaban', value: link.replace(/^https?:\/\//, ''), link }, { label: 'Penting', value: 'Cocokkan rekeningnya dengan yang tampil di link itu sebelum transfer.' }] : []),
    ...(cancel_reason ? [{ label: 'Alasan batal', value: cancel_reason }] : []),
  ];
};

const buildSignatories = (note: DebitNote): [Signatory, Signatory] => {
  const { company, issued_by, supplier_name, supplier_contact, approved_at, approved_by, created_at } = note;
  const proposed = lastProposal(note);
  const supplier = { role: 'Supplier', party: supplier_name };
  return [
    { role: 'Penerbit', party: company.company_name, mark: { label: 'DITERBITKAN', tone: 'good' }, name: issued_by, note: writeTime(proposed ? new Date(proposed.at) : created_at) },
    approved_at
      ? { ...supplier, mark: { label: 'DISETUJUI', tone: 'good' }, name: approved_by!, note: writeTime(approved_at) }
      : { ...supplier, mark: { label: 'BELUM MENYETUJUI', tone: 'wait' }, name: supplier_contact },
  ];
};

const buildClosing = ({ status, company, supplier_name }: DebitNote): string => {
  if (status === 'cancelled') return 'Debit note ini sudah dibatalkan, jadi dokumen ini tidak berlaku lagi.';
  if (status === 'paid') return `Klaim ini sudah diganti penuh. ${company.company_name} dan ${supplier_name} memegang dokumen yang sama.`;
  return status === 'open' ? 'Lunas setelah penggantiannya dicek dan disetujui penerbit.' : 'Dokumen ini baru berlaku setelah disetujui supplier.';
};

/** Tagihan klaim promo ke supplier, dengan Sales Order yang memakainya. Harga jual tidak pernah ikut */
export const renderDebitNote = (note: DebitNote, usages: UsageView[]): Promise<Buffer> => {
  const { company, promo } = note;
  // yang ditulis jumlah yang diklaim, yang bisa lebih kecil dari pemakaiannya karena return
  const rows = usages.map((row) => ({ ...row, covered_amount: row.claim.amount, covered_quantity: row.claim.quantity }));
  return renderOfficialDocument({
    title: 'DEBIT NOTE',
    no: note.note_no,
    created_at: note.created_at,
    status: MARKS[note.status],
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: [
      { label: 'Kepada', name: note.supplier_name, lines: [`${note.supplier_contact}, ${note.supplier_phone}`] },
      { label: 'Klaim', name: promo.name, lines: [promo.promo_no] },
    ],
    items: [],
    table: usageTable(promo, rows),
    total: { label: 'Total klaim', amount: note.amount },
    facts: buildFacts(note),
    signatories: { title: 'Persetujuan kedua pihak', both: buildSignatories(note) },
    check_url: note.approved_at ? checkUrl('dn', note.check_code) : null,
    closing: buildClosing(note),
  });
};
