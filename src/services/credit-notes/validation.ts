import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parsePrice } from '../purchase-orders/validation';
import { readJson } from '../return-orders/validation';
import { requireText } from '../sales-orders/validation';
import { CREDIT_NOTE_TYPES, type CreditNoteType, type ExcessUse } from './model';
import { CREDIT_NOTE_STAGES, type CreditNoteStage } from './repository';

export const parseCreditType = (value: unknown): CreditNoteType => {
  const type = CREDIT_NOTE_TYPES.find((option) => option === value);
  if (!type) throw invalid('type', 'Pilih kenapa customer dapat potongan');
  return type;
};

/** Kosong untuk daftar tanpa filter */
export const parseTypeFilter = (value: unknown): CreditNoteType | undefined => (value === undefined || value === '' ? undefined : parseCreditType(value));

export const parseCreditStage = (value: unknown): CreditNoteStage | undefined => {
  if (value === undefined || value === '') return undefined;
  const stage = CREDIT_NOTE_STAGES.find((option) => option === value);
  if (!stage) throw invalid('stage', `Tahap harus salah satu dari: ${CREDIT_NOTE_STAGES.join(', ')}`);
  return stage;
};

export const parseExcessUse = (value: unknown): ExcessUse | null => {
  if (value === undefined || value === null || value === '') return null;
  if (value !== 'balance' && value !== 'transfer') throw invalid('excess_use', 'Pilih simpan jadi saldo atau transfer ke customer');
  return value;
};

export const parseDescription = (value: unknown): string => requireText(value, 'description', 'Penjelasan untuk customer', 300);

export const parseAmount = (value: unknown): number => parsePrice(value, 'amount', 'Potongan wajib diisi dalam rupiah');

export type PriceCorrection = { item_id: string; price: number; path: string };

/** Harga yang benar per satuan di SO */
export const parseCorrections = (value: unknown): PriceCorrection[] => {
  const items = readJson(value);
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Pilih barang yang harganya kemahalan');
  const rows = items.map((item, i) => ({
    item_id: assertUuid(item?.item_id, `items[${i}].item_id`, 'Barang').toLowerCase(),
    price: parsePrice(item?.price, `items[${i}].price`, 'Harga yang benar wajib diisi dalam rupiah'),
    path: `items[${i}].price`,
  }));
  if (new Set(rows.map(({ item_id }) => item_id)).size !== rows.length) throw invalid('items', 'Satu barang cukup ditulis sekali');
  return rows;
};

/** "BCA 6123456789 a.n. Rina Hartati", diisi customer sendiri supaya tidak salah ketik */
export const parseAccount = (value: unknown): string => {
  const account = requireText(value, 'account', 'Rekening Anda', 150);
  if ((account.match(/\d/g) ?? []).length < 6 || !/[a-z]/i.test(account)) throw invalid('account', 'Isi nama bank, nomor rekening, dan nama pemiliknya');
  return account;
};
