import { invalid } from '../../utils/app-error';

/** Rekening cabang untuk pembayaran transfer Sales Order: ketiganya terisi atau ketiganya kosong */
export interface BankAccount {
  bank_name: string | null;
  bank_account_no: string | null;
  bank_account_name: string | null;
}

const FIELDS = [
  ['bank_name', 'Nama bank', 100],
  ['bank_account_no', 'Nomor rekening', 30],
  ['bank_account_name', 'Nama pemilik rekening', 150],
] as const;

type BankAccountInput = { [K in keyof BankAccount]?: unknown };

/** Kosong kalau tidak ada yang dikirim, jadi rekening yang tersimpan tidak ikut terhapus */
export const parseBankAccount = (input: BankAccountInput): Partial<BankAccount> => {
  if (FIELDS.every(([field]) => input[field] === undefined)) return {};

  const text = (field: keyof BankAccount): string => (typeof input[field] === 'string' ? input[field].trim() : '');
  if (FIELDS.every(([field]) => !text(field))) return { bank_name: null, bank_account_no: null, bank_account_name: null };

  for (const [field, label, max] of FIELDS) {
    if (!text(field)) throw invalid(field, `${label} wajib diisi`);
    if (text(field).length > max) throw invalid(field, `${label} maksimal ${max} karakter`);
  }
  const bank_account_no = text('bank_account_no').replace(/[\s.-]/g, '');
  if (!/^\d{5,30}$/.test(bank_account_no)) throw invalid('bank_account_no', 'Nomor rekening harus 5 sampai 30 digit angka');
  return { bank_name: text('bank_name'), bank_account_no, bank_account_name: text('bank_account_name') };
};
