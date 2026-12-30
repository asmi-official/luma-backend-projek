import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { shownPrice } from '../../utils/pack';
import { rupiah } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { lastProposal } from '../trade-promos/agreement';
import { writeDate } from '../trade-promos/describe';
import { describeTerms } from './describe';
import type SupplierAgreement from './model';

export const KIND_LABEL = { price: 'Kesepakatan Harga', cost: 'Kesepakatan Biaya' } as const;

const buildStatus = ({ status, approved_at }: SupplierAgreement): Mark => {
  if (status === 'cancelled') return { label: 'DIBATALKAN', tone: 'bad' };
  if (status === 'stopped') return { label: 'DIHENTIKAN', tone: 'bad' };
  return approved_at ? { label: 'RESMI', tone: 'good' } : { label: 'USULAN, BELUM RESMI', tone: 'wait' };
};

const buildSignatories = (agreement: SupplierAgreement): [Signatory, Signatory] => {
  const { company, supplier_name, supplier_contact, approved_at, approved_by } = agreement;
  const proposed = lastProposal(agreement);
  const supplier = { role: 'Supplier', party: supplier_name };
  return [
    { role: 'Penerbit', party: company.company_name, mark: { label: 'DITERBITKAN', tone: 'good' }, name: proposed?.by ?? company.company_name, note: writeTime(proposed ? new Date(proposed.at) : agreement.created_at) },
    approved_at
      ? { ...supplier, mark: { label: 'DISETUJUI', tone: 'good' }, name: approved_by!, note: writeTime(approved_at) }
      : { ...supplier, mark: { label: 'BELUM MENYETUJUI', tone: 'wait' }, name: supplier_contact },
  ];
};

const priceTable = (prices: NonNullable<SupplierAgreement['prices']>): NonNullable<OfficialDocument['table']> => ({
  columns: [
    { label: 'Barang', share: 40 },
    { label: 'Keterangan', share: 22 },
    { label: 'Satuan', share: 14 },
    { label: 'Harga', share: 24, align: 'right' },
  ],
  rows: prices.map(({ name, unit, pack_unit, pack_size, price }) => [name, pack_unit ? `Isi ${formatQuantity(pack_size!)} ${unit}` : '', pack_unit ?? unit, rupiah(shownPrice({ quantity: pack_size ?? 1, price, pack_size }))]),
});

export const agreementFileName = ({ agreement_no, kind, approved_at }: SupplierAgreement): string =>
  `${KIND_LABEL[kind].replace(' ', '-')}-${agreement_no.replace(/\//g, '-')}${approved_at ? '' : '-USULAN'}.pdf`;

const CLOSING = {
  price: 'Harga di atas berlaku untuk semua Purchase Order dalam masa berlakunya. Kalau harga di PO lebih mahal, selisihnya ditagih dengan debit note.',
  cost: 'Biaya di atas dibayar dulu oleh pembeli, lalu ditagih ke supplier dengan debit note beserta bukti bayarnya.',
} as const;

export const renderAgreement = (agreement: SupplierAgreement): Promise<Buffer> => {
  const { kind, company, prices, starts_on, ends_on, stop_reason, supplier_name, supplier_contact, supplier_phone } = agreement;
  return renderOfficialDocument({
    title: KIND_LABEL[kind].toUpperCase(),
    no: agreement.agreement_no,
    created_at: agreement.created_at,
    status: buildStatus(agreement),
    company: { name: company.company_name, address: company.address, phone: company.phone },
    parties: [
      { label: 'Kepada', name: supplier_name, lines: [`${supplier_contact}, ${supplier_phone}`] },
      { label: 'Berlaku', name: 'Untuk semua PO', lines: [`${writeDate(starts_on)} sampai ${writeDate(ends_on)}`] },
    ],
    items: [],
    ...(prices && { table: priceTable(prices) }),
    facts: [...(prices ? [] : describeTerms(agreement)), ...(stop_reason ? [{ label: 'Alasan berhenti', value: stop_reason }] : [])],
    signatories: { title: 'Kedua pihak', both: buildSignatories(agreement) },
    check_url: agreement.approved_at ? checkUrl('ks', agreement.check_code) : null,
    closing: agreement.approved_at ? CLOSING[kind] : 'Kesepakatan ini baru berlaku setelah disetujui supplier.',
  });
};
