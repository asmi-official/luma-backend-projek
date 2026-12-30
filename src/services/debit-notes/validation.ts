import { invalid } from '../../utils/app-error';
import { formatQuantity } from '../../utils/quantity';
import { rupiah } from '../../utils/pdf';
import { wibDate } from '../../utils/time';
import { REPAYMENT_METHODS, type RepaymentMethod } from '../debit-note-payments/model';
import { DEBIT_NOTE_TYPES, type DebitNoteType } from './model';
import { parseDay } from '../trade-promos/validation';

/** Kosong untuk daftar tanpa filter, dan untuk form klaim promo */
export const parseNoteType = (value: unknown): DebitNoteType | undefined => {
  if (value === undefined || value === '') return undefined;
  const type = DEBIT_NOTE_TYPES.find((option) => option === value);
  if (!type) throw invalid('type', `Tipe harus salah satu dari: ${DEBIT_NOTE_TYPES.join(', ')}`);
  return type;
};

const MAX_DAYS_AHEAD = 60;
const DAY = 24 * 60 * 60 * 1000;

export const parseMethod = (value: unknown): RepaymentMethod => {
  const method = REPAYMENT_METHODS.find((option) => option === value);
  if (!method) throw invalid('method', 'Pilih cara menggantinya');
  return method;
};

/** Uang tidak bisa bertanggal besok, tetapi barang boleh baru dikirim beberapa hari lagi */
export const parseSentOn = (value: unknown, method: RepaymentMethod): string => {
  const isGoods = method === 'goods';
  const date = parseDay(value, 'sent_on', isGoods ? 'Tanggal kirim' : 'Tanggal');
  const latest = wibDate(new Date(Date.now() + (isGoods ? MAX_DAYS_AHEAD * DAY : 0)));
  if (date > latest) throw invalid('sent_on', isGoods ? `Tanggal kirim paling lambat ${MAX_DAYS_AHEAD} hari lagi` : 'Tanggalnya tidak boleh lebih dari hari ini');
  return date;
};

/** Dari form multipart, jadi angkanya berupa teks. Kosong berarti seluruh sisanya */
const parseUpTo = (value: unknown, field: string, label: string, rest: number, write: (value: number) => string): number => {
  if (value === undefined || value === '') return rest;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw invalid(field, `${label} harus bilangan bulat lebih dari 0`);
  if (number > rest) throw invalid(field, `${label} paling banyak ${write(rest)}`);
  return number;
};

export const parseRepaid = (value: unknown, rest: number): number => parseUpTo(value, 'amount', 'Jumlah uang', rest, rupiah);

export const parseReplaced = (value: unknown, rest: number, unit: string): number => parseUpTo(value, 'quantity', 'Jumlah barang', rest, (number) => `${formatQuantity(number)} ${unit}`);
