import { invalid } from '../../utils/app-error';
import { rupiah } from '../../utils/pdf';
import { assertUuid } from '../../utils/quantity';
import { parseQuantities } from '../delivery-orders/validation';
import { requireText } from '../sales-orders/validation';
import type ReturnOrderItem from '../return-order-items/model';
import { RETURN_STATUSES, type ReturnOrderStatus, type ReturnResolution } from './model';
import type { CreateReturnOrderInput } from './types';

const readJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw invalid('items', 'Daftar barang tidak bisa dibaca');
  }
};

const parseResolution = (value: unknown): ReturnResolution => {
  if (value !== 'replacement' && value !== 'refund') throw invalid('resolution', 'Pilih barang pengganti atau uang kembali');
  return value;
};

export const parseReturnOrder = (input: CreateReturnOrderInput = {}) => ({
  delivery_order_id: assertUuid(input.delivery_order_id, 'delivery_order_id', 'DO'),
  quantities: parseQuantities(readJson(input.items), 'dikembalikan'),
  agreement: {
    reason: requireText(input.reason, 'reason', 'Alasan', 200),
    approved_by: requireText(input.approved_by, 'approved_by', 'Nama yang menyetujui', 100),
    resolution: parseResolution(input.resolution),
  },
});

export const parseReturnStatus = (value: unknown): ReturnOrderStatus | undefined => {
  if (value === undefined || value === '') return undefined;
  const status = RETURN_STATUSES.find((known) => known === value);
  if (!status) throw invalid('status', `Status harus salah satu dari: ${RETURN_STATUSES.join(', ')}`);
  return status;
};

type RefundItem = Pick<ReturnOrderItem, 'id' | 'quantity' | 'sales_order_item'>;

const valueOf = ({ quantity, sales_order_item }: RefundItem): number => quantity * Number(sales_order_item.price);

/** Uangnya dibagi menurut nilai tiap produk; pembulatannya masuk ke produk terakhir supaya jumlahnya pas */
export const splitRefund = (items: RefundItem[], value: unknown): { amount: number; shares: Map<string, number> } => {
  const amount = Number(value);
  if (!value || !Number.isInteger(amount) || amount < 1) throw invalid('amount', 'Uang yang dikembalikan wajib diisi dalam rupiah');
  const total = items.reduce((sum, item) => sum + valueOf(item), 0);
  if (amount > Math.round(total)) throw invalid('amount', `Maksimal ${rupiah(Math.round(total))}, sesuai harga barangnya`);

  let rest = amount;
  const shares = new Map(
    items.map((item, index) => {
      const share = index === items.length - 1 ? rest : Math.floor((amount * valueOf(item)) / total);
      rest -= share;
      return [item.id, share];
    })
  );
  return { amount, shares };
};
