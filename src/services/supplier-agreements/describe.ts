import { rupiah } from '../../utils/pdf';
import { shownPrice } from '../../utils/pack';
import { formatQuantity } from '../../utils/quantity';
import { writeDate } from '../trade-promos/describe';
import type SupplierAgreement from './model';
import type { AgreedPrice } from './model';

/** "Rp280.000 per karton", dengan satuan yang dipakai saat menyepakatinya */
export const writeAgreedPrice = ({ price, unit, pack_unit, pack_size }: AgreedPrice): string =>
  `${rupiah(shownPrice({ quantity: pack_size ?? 1, price, pack_size }))} per ${pack_unit ?? unit}`;

type Terms = Pick<SupplierAgreement, 'prices' | 'max_amount' | 'name' | 'kind'>;

/** Nama di daftar: barangnya untuk harga, nama biayanya untuk biaya */
export const titleOf = ({ kind, prices, name }: Pick<Terms, 'kind' | 'prices' | 'name'>): string => {
  if (kind === 'cost') return name;
  const names = prices!.map((row) => row.name);
  return names.length > 3 ? `${names.slice(0, 3).join(', ')}, dan ${names.length - 3} lainnya` : names.join(', ');
};

export const describeAgreement = (agreement: Terms): string => {
  if (agreement.kind === 'price') return agreement.prices!.map((row) => `${row.name} ${writeAgreedPrice(row)}`).join(', ');
  return `${agreement.name}, ${agreement.max_amount === null ? 'ditanggung semua' : `paling banyak ${rupiah(agreement.max_amount)} per PO`}`;
};

/** Sama di PDF, link supplier, dan halaman cek */
export const describeTerms = (agreement: Terms & Pick<SupplierAgreement, 'starts_on' | 'ends_on'>): { label: string; value: string }[] => [
  ...(agreement.kind === 'price'
    ? agreement.prices!.map((row) => ({ label: row.name, value: `${writeAgreedPrice(row)}${row.pack_unit ? ` (isi ${formatQuantity(row.pack_size!)} ${row.unit})` : ''}` }))
    : [
        { label: 'Biaya', value: agreement.name },
        { label: 'Yang ditanggung', value: agreement.max_amount === null ? 'Semua' : `Paling banyak ${rupiah(agreement.max_amount)} per PO` },
      ]),
  { label: 'Berlaku', value: `${writeDate(agreement.starts_on)} sampai ${writeDate(agreement.ends_on)}` },
];
