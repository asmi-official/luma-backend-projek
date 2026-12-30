import { invalid } from '../../utils/app-error';
import { rupiah } from '../../utils/pdf';
import { parseQuantities } from '../delivery-orders/validation';
import { requireText } from '../sales-orders/validation';
import { RETURN_STATUSES, type ReturnOrderStatus, type ReturnResolution } from './model';
import type { ApprovalInput } from './types';

/** items di kiriman multipart berupa teks JSON */
export const readJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw invalid('items', 'Daftar barang tidak bisa dibaca');
  }
};

export const parseResolution = (value: unknown): ReturnResolution => {
  if (value !== 'replacement' && value !== 'refund') throw invalid('resolution', 'Pilih barang pengganti atau uang kembali');
  return value;
};

/** Alasan dan penyelesaian yang diusulkan; berlaku sesudah pihak lain menyetujuinya */
export const parseProposal = (input: { reason?: unknown; resolution?: unknown }) => ({
  reason: requireText(input.reason, 'reason', 'Alasan', 200),
  resolution: parseResolution(input.resolution),
});

export const parseReturnedQuantities = (items: unknown): Map<string, number> => parseQuantities(readJson(items), 'dikembalikan');

/** Nama yang menyetujui, dan rekeningnya kalau uangnya harus ditransfer ke customer */
export const parseApproval = (input: ApprovalInput = {}, needsAccount: boolean) => {
  const approved_by = requireText(input.name, 'name', 'Nama yang menyetujui', 100);
  if (!needsAccount) return { approved_by };
  const refund_account = requireText(input.account, 'account', 'Rekening untuk uang kembali', 150);
  if ((refund_account.match(/\d/g) ?? []).length < 6 || !/[a-z]/i.test(refund_account)) throw invalid('account', 'Isi nama bank, nomor rekening, dan nama pemiliknya');
  return { approved_by, refund_account };
};

export const parseReturnStatus = (value: unknown): ReturnOrderStatus | undefined => {
  if (value === undefined || value === '') return undefined;
  const status = RETURN_STATUSES.find((known) => known === value);
  if (!status) throw invalid('status', `Status harus salah satu dari: ${RETURN_STATUSES.join(', ')}`);
  return status;
};

type RefundItem = { id: string; quantity: number; price: number };

const valueOf = ({ quantity, price }: Omit<RefundItem, 'id'>): number => quantity * price;

/** Uang yang disepakati: seharga barangnya, atau kurang dari itu kalau diisi */
export const parseRefundAmount = (items: Omit<RefundItem, 'id'>[], value: unknown): number => {
  const total = Math.round(items.reduce((sum, item) => sum + valueOf(item), 0));
  // barang bonus saja: tidak ada uang yang kembali
  if (value === undefined || value === '' || total === 0) return total;
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount < 1) throw invalid('refund_amount', 'Uang yang dikembalikan wajib diisi dalam rupiah');
  if (amount > total) throw invalid('refund_amount', `Maksimal ${rupiah(total)}, sesuai harga barangnya`);
  return amount;
};

/** Uangnya dibagi menurut nilai tiap produk; pembulatannya masuk ke produk terakhir supaya jumlahnya pas */
export const splitRefund = (items: RefundItem[], amount: number): Map<string, number> => {
  const total = items.reduce((sum, item) => sum + valueOf(item), 0);
  let rest = amount;
  return new Map(
    items.map((item, index) => {
      const share = index === items.length - 1 ? rest : total === 0 ? 0 : Math.floor((amount * valueOf(item)) / total);
      rest -= share;
      return [item.id, share];
    })
  );
};
