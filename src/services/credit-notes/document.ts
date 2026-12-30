import { checkUrl, customerCreditUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah, writeDay } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { lastProposal } from '../trade-promos/agreement';
import { restBalance } from './balance';
import type CreditNote from './model';
import type { CreditNoteStatus } from './model';
import { typeLabel } from './prepare';

const UNOFFICIAL: Mark = { label: 'USULAN, BELUM RESMI', tone: 'wait' };
const MARKS: Record<CreditNoteStatus, Mark> = {
  review: UNOFFICIAL,
  proposed: UNOFFICIAL,
  revising: UNOFFICIAL,
  transfer: { label: 'RESMI, MENUNGGU TRANSFER', tone: 'wait' },
  balance: { label: 'RESMI', tone: 'good' },
  done: { label: 'RESMI', tone: 'good' },
  cancelled: { label: 'DIBATALKAN', tone: 'bad' },
};
const FILE_LABEL: Record<CreditNoteStatus, string> = { review: 'USULAN', proposed: 'USULAN', revising: 'USULAN', transfer: 'RESMI', balance: 'RESMI', done: 'RESMI', cancelled: 'BATAL' };

export const creditFileName = ({ note_no, status }: Pick<CreditNote, 'note_no' | 'status'>): string => `Credit-Note-${note_no.replace(/\//g, '-')}-${FILE_LABEL[status]}.pdf`;

const priceTable = (items: CreditNote['items']): NonNullable<OfficialDocument['table']> => ({
  columns: [
    { label: 'Barang', share: 30 },
    { label: 'Jumlah', share: 16 },
    { label: 'Harga di invoice', share: 18, align: 'right' },
    { label: 'Harga benar', share: 18, align: 'right' },
    { label: 'Potongan', share: 18, align: 'right' },
  ],
  rows: items.map(({ name, quantity, unit, billed_price, correct_price, amount }) => [name, `${formatQuantity(quantity)} ${unit}`, rupiah(billed_price), rupiah(correct_price), rupiah(amount)]),
});

/** Ke mana uangnya: tagihan yang dipotong, saldo, atau transfer */
const useFacts = (note: CreditNote): OfficialDocument['facts'] => {
  if (!note.approved_at) return [];
  const { bill_amount, balance_amount, transfer_amount, sales_order } = note;
  return [
    ...(bill_amount > 0 ? [{ label: 'Memotong tagihan', value: `${sales_order.so_no}, ${rupiah(bill_amount)}` }] : []),
    ...(balance_amount > 0 ? [{ label: 'Disimpan jadi saldo', value: `${rupiah(balance_amount)}, sisa ${rupiah(restBalance(note))}` }] : []),
    ...(transfer_amount > 0 ? [{ label: 'Ditransfer ke customer', value: note.transferred_at ? `${rupiah(transfer_amount)}, ${writeDay(note.transferred_at)}` : `${rupiah(transfer_amount)}, belum ditransfer` }] : []),
  ];
};

const buildFacts = (note: CreditNote): OfficialDocument['facts'] => {
  const link = customerCreditUrl(note.id);
  const isWaiting = ['proposed', 'revising'].includes(note.status);
  return [
    { label: 'Alasan', value: typeLabel(note.type) },
    { label: 'Penjelasan', value: note.description },
    ...useFacts(note),
    ...(isWaiting && link ? [{ label: 'Setujui di sini', value: link.replace(/^https?:\/\//, ''), link }] : []),
    ...(note.cancel_reason ? [{ label: 'Alasan batal', value: note.cancel_reason }] : []),
  ];
};

const buildSignatories = (note: CreditNote): [Signatory, Signatory] => {
  const proposed = lastProposal(note);
  const customer = { role: 'Customer', party: note.customer_name };
  return [
    { role: 'Penerbit', party: note.company.company_name, mark: { label: 'DITERBITKAN', tone: 'good' }, name: note.issued_by, note: writeTime(proposed ? new Date(proposed.at) : note.created_at) },
    note.approved_at
      ? { ...customer, mark: { label: 'DISETUJUI', tone: 'good' }, name: note.approved_by!, note: writeTime(note.approved_at) }
      : { ...customer, mark: { label: 'BELUM MENYETUJUI', tone: 'wait' }, name: note.contact_name },
  ];
};

const buildClosing = ({ status }: CreditNote): string => {
  if (status === 'cancelled') return 'Credit note ini sudah dibatalkan, jadi dokumen ini tidak berlaku lagi.';
  if (['review', 'proposed', 'revising'].includes(status)) return 'Dokumen ini baru berlaku setelah disetujui customer.';
  return 'Potongan ini mengurangi tagihan atau menjadi saldo, bukan pembayaran. Stok barang tidak berubah.';
};

/** Potongan untuk customer. Hanya uang: tidak ada barang yang keluar atau masuk */
export const renderCreditNote = (note: CreditNote): Promise<Buffer> =>
  renderOfficialDocument({
    title: 'CREDIT NOTE',
    no: note.note_no,
    created_at: note.created_at,
    status: MARKS[note.status],
    company: { name: note.company.company_name, address: note.company.address, phone: note.company.phone },
    parties: [
      { label: 'Kepada', name: note.customer_name, lines: [note.contact_name === note.customer_name ? note.customer_phone : `${note.contact_name}, ${note.customer_phone}`] },
      { label: 'Untuk pesanan', name: note.sales_order.so_no, lines: [writeDay(note.sales_order.created_at)] },
    ],
    items: [],
    ...(note.items.length > 0 && { table: priceTable(note.items) }),
    total: { label: 'Total potongan', amount: Number(note.amount) },
    facts: buildFacts(note),
    signatories: { title: 'Persetujuan kedua pihak', both: buildSignatories(note) },
    check_url: note.approved_at ? checkUrl('cn', note.check_code) : null,
    closing: buildClosing(note),
  });
