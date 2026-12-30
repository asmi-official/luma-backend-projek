import { checkUrl } from '../../utils/document-check';
import { renderOfficialDocument, writeTime, type Mark, type OfficialDocument, type Signatory } from '../../utils/official-document';
import { rupiah } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import { writeDay } from '../../utils/pdf';
import type { UsageView } from '../trade-promo-usages/claim';
import { lastProposal } from './agreement';
import { describeTerms } from './describe';
import type TradePromo from './model';

const buildStatus = ({ status, approved_at }: TradePromo): Mark => {
  if (status === 'cancelled') return { label: 'DIBATALKAN', tone: 'bad' };
  if (status === 'stopped') return { label: 'DIHENTIKAN', tone: 'bad' };
  return approved_at ? { label: 'RESMI', tone: 'good' } : { label: 'USULAN, BELUM RESMI', tone: 'wait' };
};

const buildSignatories = (promo: TradePromo): [Signatory, Signatory] => {
  const { company, supplier_name, supplier_contact, approved_at, approved_by, created_at, history } = promo;
  const proposed = lastProposal(promo);
  const issuer: Signatory = { role: 'Penerbit', party: company.company_name, mark: { label: 'DITERBITKAN', tone: 'good' }, name: proposed?.by ?? company.company_name, note: writeTime(proposed ? new Date(proposed.at) : created_at) };
  const other = supplier_name ? { role: 'Supplier', party: supplier_name } : { role: 'Pemilik usaha', party: company.company_name };
  if (approved_at) return [issuer, { ...other, mark: { label: 'DISETUJUI', tone: 'good' }, name: approved_by!, note: writeTime(approved_at) }];
  return [issuer, { ...other, mark: { label: history.length ? 'BELUM MENYETUJUI' : 'BELUM DITERBITKAN', tone: 'wait' }, name: supplier_contact ?? company.company_name }];
};

const buildParties = ({ supplier_name, supplier_contact, supplier_phone, company, name, funded_by }: TradePromo): OfficialDocument['parties'] => [
  { label: 'Kepada', name: supplier_name ?? company.company_name, lines: [supplier_name && `${supplier_contact}, ${supplier_phone}`] },
  { label: 'Promo', name, lines: [funded_by === 'supplier' ? `Ditanggung ${supplier_name}` : 'Ditanggung sendiri'] },
];

const buildBase = (promo: TradePromo) => ({
  no: promo.promo_no,
  company: { name: promo.company.company_name, address: promo.company.address, phone: promo.company.phone },
  parties: buildParties(promo),
  items: [],
  signatories: { title: 'Kedua pihak', both: buildSignatories(promo) },
  check_url: promo.approved_at ? checkUrl('pr', promo.check_code) : null,
});

export const promoFileName = ({ promo_no, approved_at }: TradePromo, kind: 'letter' | 'report'): string =>
  `${kind === 'letter' ? 'Surat-Promo' : 'Laporan-Promo'}-${promo_no.replace(/\//g, '-')}${kind === 'letter' && !approved_at ? '-USULAN' : ''}.pdf`;

/** Surat Promo: kesepakatan yang disetujui supplier sebelum promonya dipakai */
export const renderPromoLetter = (promo: TradePromo): Promise<Buffer> =>
  renderOfficialDocument({
    ...buildBase(promo),
    title: 'SURAT PROMO',
    created_at: promo.created_at,
    status: buildStatus(promo),
    facts: [...describeTerms(promo), ...(promo.stop_reason ? [{ label: 'Alasan berhenti', value: promo.stop_reason }] : [])],
    closing: promo.approved_at
      ? `Setiap pemakaian dilaporkan ke supplier. ${promo.company.company_name} dan ${promo.supplier_name ?? promo.company.company_name} memegang dokumen yang sama.`
      : 'Promo ini baru bisa dipakai setelah disetujui supplier.',
  });

type ReportRow = Pick<UsageView, 'so_no' | 'customer' | 'used_at' | 'given_quantity' | 'bought_quantity' | 'covered_amount' | 'covered_quantity'>;

/** Yang boleh dilihat supplier: SO mana, siapa, dan berapa. Harga jual, nomor WhatsApp, dan alamat customer tidak pernah ikut */
export const usageTable = ({ form, products, free_product }: Pick<TradePromo, 'form' | 'products' | 'free_product'>, rows: ReportRow[]): NonNullable<OfficialDocument['table']> => {
  const isGoods = form === 'goods';
  return {
    columns: [
      { label: 'Sales Order', share: 26 },
      { label: 'Customer', share: 23 },
      { label: 'Tanggal', share: 23 },
      { label: 'Dibeli', share: 13, align: 'right' },
      { label: isGoods ? 'Gratis' : 'Potongan', share: 15, align: 'right' },
    ],
    rows: rows.map((row) => [
      row.so_no,
      row.customer,
      writeDay(row.used_at),
      `${formatQuantity(row.bought_quantity)} ${products[0]!.unit}`,
      isGoods ? `${formatQuantity(row.covered_quantity)} ${free_product!.unit}` : rupiah(row.covered_amount),
    ]),
  };
};

export const renderPromoReport = (promo: TradePromo, usages: UsageView[]): Promise<Buffer> => {
  const rows = usages.filter(({ claim }) => claim.state !== 'cancelled');
  const isGoods = promo.form === 'goods';
  const spent = rows.reduce((sum, row) => sum + (isGoods ? row.covered_quantity : row.covered_amount), 0);
  const write = (value: number) => (isGoods ? `${formatQuantity(value)} ${promo.free_product!.unit}` : rupiah(value));
  return renderOfficialDocument({
    ...buildBase(promo),
    title: 'LAPORAN PROMO',
    created_at: new Date(),
    status: { label: promo.status === 'stopped' ? 'DIHENTIKAN' : 'TERCATAT', tone: promo.status === 'stopped' ? 'bad' : 'good' },
    table: usageTable(promo, rows),
    facts: [
      { label: 'Total terpakai', value: `${write(spent)} di ${rows.length} Sales Order` },
      { label: 'Sisa limit', value: promo.budget === null ? 'Tanpa batas' : write(Math.max(0, promo.budget - spent)) },
      ...(promo.claim_until ? [{ label: 'Batas klaim', value: describeTerms(promo).find(({ label }) => label === 'Batas klaim')!.value }] : []),
    ],
    closing: 'Laporan ini hanya untuk diketahui. Tagihannya dikirim terpisah sebagai debit note.',
  });
};
