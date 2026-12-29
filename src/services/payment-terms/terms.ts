import { invalid } from '../../utils/app-error';
import { rupiah, writeDay } from '../../utils/pdf';
import { wibDate, wibDayStart } from '../../utils/time';

// full    → dibayar penuh sebelum dikerjakan
// deposit → sebagian di muka (DP), sisanya menurut balance_due
// tempo   → barang diterima dulu, dibayar penuh sesudahnya
export type PaymentTerm = 'full' | 'deposit' | 'tempo';
/** Kapan sisanya dibayar */
export type BalanceDue = 'before_shipping' | 'after_delivery';

/** Kolom cara bayar yang sama di sales_orders dan purchase_orders */
export interface PaymentTerms {
  payment_term: PaymentTerm;
  deposit_amount: string | number | null;
  balance_due: BalanceDue | null;
  /** Jatuh tempo dalam hari sejak semua barang diterima; hanya untuk after_delivery */
  tempo_days: number | null;
}

export interface PaymentTermsInput {
  payment_term?: unknown;
  deposit_amount?: unknown;
  balance_due?: unknown;
  tempo_days?: unknown;
}

const MAX_TEMPO_DAYS = 365;
const FULL: PaymentTerms = { payment_term: 'full', deposit_amount: null, balance_due: null, tempo_days: null };

export const parseTempoDays = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TEMPO_DAYS) {
    throw invalid('tempo_days', `Jatuh tempo harus 1 sampai ${MAX_TEMPO_DAYS} hari`);
  }
  return value;
};

const parseDeposit = (value: unknown, total: number): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw invalid('deposit_amount', 'Nominal DP wajib diisi dalam rupiah');
  if (value >= total) throw invalid('deposit_amount', 'DP harus lebih kecil dari totalnya. Kalau dibayar semua di muka, pilih Lunas');
  return value;
};

/** `total` = tagihannya dalam rupiah bulat. Tidak diisi berarti Lunas, seperti sebelum ada DP dan Tempo */
export const parseTerms = (input: PaymentTermsInput = {}, total: number): PaymentTerms => {
  const { payment_term = 'full', balance_due } = input;
  if (payment_term === 'full') return FULL;
  if (payment_term === 'tempo') return { payment_term, deposit_amount: null, balance_due: 'after_delivery', tempo_days: parseTempoDays(input.tempo_days) };
  if (payment_term !== 'deposit') throw invalid('payment_term', 'Cara bayar harus Lunas, DP, atau Tempo');

  const deposit_amount = parseDeposit(input.deposit_amount, total);
  if (balance_due !== 'before_shipping' && balance_due !== 'after_delivery') throw invalid('balance_due', 'Pilih kapan sisanya dibayar');
  return { payment_term, deposit_amount, balance_due, tempo_days: balance_due === 'after_delivery' ? parseTempoDays(input.tempo_days) : null };
};

/** Barang keluar sebelum uangnya lunas, jadi menjadi hutang */
export const isOnCredit = ({ balance_due }: Pick<PaymentTerms, 'balance_due'>): boolean => balance_due === 'after_delivery';

export const depositOf = ({ deposit_amount }: Pick<PaymentTerms, 'deposit_amount'>): number => Number(deposit_amount ?? 0);

const DAY_MS = 24 * 60 * 60 * 1000;

/** 'YYYY-MM-DD' sesudah atau sebelum sebuah tanggal WIB */
export const addDays = (date: string, days: number): string => wibDate(new Date(wibDayStart(date).getTime() + days * DAY_MS));

/** Positif = sudah lewat jatuh tempo sekian hari */
export const daysPast = (due_date: string, today = wibDate(new Date())): number => Math.round((wibDayStart(today).getTime() - wibDayStart(due_date).getTime()) / DAY_MS);

/** Jatuh tempo dihitung dari tanggal semua barangnya diterima */
export const dueDateFrom = (received_at: Date, { balance_due, tempo_days }: PaymentTerms): string | null =>
  balance_due === 'after_delivery' && tempo_days ? addDays(wibDate(received_at), tempo_days) : null;

export type Installment = {
  kind: 'full' | 'deposit' | 'final';
  label: string;
  /** Untuk yang sudah dibayar: uang yang benar-benar masuk */
  amount: number;
  paid_at: Date | null;
  due_date: string | null;
  /** Kapan harus dibayar kalau tanggalnya belum ada */
  due_note: string | null;
};

export const finalNote = ({ balance_due, tempo_days }: Pick<PaymentTerms, 'balance_due' | 'tempo_days'>): string => (balance_due === 'after_delivery' ? `${tempo_days} hari setelah semua barang diterima` : 'Sebelum barang dikirim');

type Bill = PaymentTerms & { due_date: string | null };
type Money = { amount: number; at: Date };

/**
 * Jadwal bayar sesuai uang yang sudah masuk: pembayaran sampai DP-nya cukup menjadi satu baris DP, selebihnya pelunasan.
 * `payable` = tagihan sesudah dipotong return.
 */
export const buildSchedule = (bill: Bill, payable: number, payments: Money[]): Installment[] => {
  const deposit = Math.min(depositOf(bill), payable);
  const rows: Installment[] = [];
  let paid = 0;
  let index = 0;
  if (deposit > 0) {
    while (index < payments.length && paid < deposit) paid += payments[index++]!.amount;
    const isMet = paid >= deposit;
    if (paid > 0) rows.push({ kind: 'deposit', label: 'DP', amount: paid, paid_at: payments[index - 1]!.at, due_date: null, due_note: null });
    if (!isMet) rows.push({ kind: 'deposit', label: paid > 0 ? 'Kurang DP' : 'DP', amount: deposit - paid, paid_at: null, due_date: null, due_note: 'Sebelum dikerjakan' });
    paid = Math.max(paid, deposit);
  }
  const kind = bill.payment_term === 'deposit' ? 'final' : 'full';
  const label = bill.payment_term === 'full' ? 'Lunas' : 'Pelunasan';
  for (const { amount, at } of payments.slice(index)) {
    rows.push({ kind, label, amount, paid_at: at, due_date: null, due_note: null });
    paid += amount;
  }
  if (payable > paid) {
    rows.push({ kind, label, amount: payable - paid, paid_at: null, due_date: bill.due_date, due_note: bill.due_date || bill.payment_term === 'full' ? null : finalNote(bill) });
  }
  return rows;
};

/** Satu baris jadwal untuk dokumen dan pesan */
export const describeInstallment = ({ amount, paid_at, due_date, due_note }: Omit<Installment, 'kind' | 'label'>): string => {
  const when = paid_at ? `dibayar ${writeDay(paid_at)}` : due_date ? `jatuh tempo ${writeDay(wibDayStart(due_date))}` : due_note;
  return when ? `${rupiah(amount)}, ${when[0]!.toLowerCase()}${when.slice(1)}` : rupiah(amount);
};

/** Cara bayarnya dalam satu kalimat pendek */
export const describeTerms = (terms: PaymentTerms): string => {
  if (terms.payment_term === 'full') return 'Lunas di muka';
  if (terms.payment_term === 'tempo') return `Tempo ${terms.tempo_days} hari setelah semua barang diterima`;
  return `DP ${rupiah(depositOf(terms))}, sisanya ${terms.balance_due === 'after_delivery' ? `${terms.tempo_days} hari setelah semua barang diterima` : 'sebelum barang dikirim'}`;
};
