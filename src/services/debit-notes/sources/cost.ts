import { type Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../../utils/app-error';
import { rupiah } from '../../../utils/pdf';
import { assertUuid } from '../../../utils/quantity';
import { lockOwnPurchaseOrder } from '../../purchase-orders/lock';
import type PurchaseOrder from '../../purchase-orders/model';
import { lockPurchase } from '../../purchases/repository';
import type Purchase from '../../purchases/model';
import { requireText } from '../../sales-orders/validation';
import type SupplierAgreement from '../../supplier-agreements/model';
import { findCostAgreement } from '../../supplier-agreements/repository';
import { findClaimedCosts, isExpenseClaimed } from './cost-repository';
import type { ClaimSource } from './types';

const readAgreement = async (id: unknown, order: PurchaseOrder, spent_on: string, t: Transaction): Promise<SupplierAgreement | null> => {
  if (!id) return null;
  const agreement = await findCostAgreement(assertUuid(id, 'supplier_agreement_id', 'Kesepakatan'), order.company_id, spent_on, t);
  if (!agreement) throw invalid('supplier_agreement_id', 'Kesepakatan ini belum disetujui atau tidak berlaku di tanggal pengeluarannya');
  if (agreement.supplier_id !== order.supplier_id) throw invalid('purchase_order_id', `PO ini bukan dari ${agreement.supplier_name}`);
  return agreement;
};

/** Dikunci, supaya pengeluaran yang sama tidak ditagih dua kali dan tidak terhapus di tengah jalan */
const readExpense = async (id: unknown, order: PurchaseOrder, note_id: string, t: Transaction): Promise<Purchase> => {
  const expense = await lockPurchase(assertUuid(id, 'expense_id', 'Pengeluaran'), t);
  if (!expense || expense.owner_id !== order.owner_id || expense.company_id !== order.company_id) throw invalid('expense_id', 'Pengeluaran tidak ditemukan di cabang PO ini');
  if (expense.status !== 'Selesai' || Number(expense.total_amount) < 1) throw invalid('expense_id', 'Hanya pengeluaran yang sudah selesai yang bisa ditagih');
  if (expense.purchase_order_id || expense.debit_note_id) throw invalid('expense_id', 'Pembayaran PO tidak bisa ditagih sebagai biaya');
  if (await isExpenseClaimed(expense.id, note_id, t)) throw new ConflictError('Pengeluaran ini sudah ditagih di debit note lain');
  return expense;
};

/** Batasnya per PO, jadi dikurangi yang sudah ditagih untuk PO yang sama */
const countAmount = async (expense: Purchase, agreement: SupplierAgreement | null, order: PurchaseOrder, note_id: string, t: Transaction): Promise<number> => {
  const spent = Math.round(Number(expense.total_amount));
  if (!agreement || agreement.max_amount === null) return spent;
  const claimed = await findClaimedCosts(agreement.id, [order.id], t, note_id);
  const rest = agreement.max_amount - (claimed.get(order.id) ?? 0);
  if (rest <= 0) throw new ConflictError(`${agreement.name} untuk ${order.po_no} sudah ditagih sampai batasnya`);
  return Math.min(spent, rest);
};

/** Biaya yang dibayar lebih dulu dan ditanggung supplier, diambil dari Pengeluaran */
export const costSource: ClaimSource = {
  prepare: async ({ input, proof, saved_proof, note_id, requester }, t) => {
    const order = await lockOwnPurchaseOrder(input.purchase_order_id as string, requester, t);
    if (order.status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
    const expense = await readExpense(input.expense_id, order, note_id, t);
    const agreement = await readAgreement(input.supplier_agreement_id, order, expense.purchase_date, t);
    if (!proof && !saved_proof && !expense.attachment_url) throw invalid('proof', 'Bukti bayar wajib diisi');
    const amount = await countAmount(expense, agreement, order, note_id, t);
    const description = agreement?.name ?? requireText(input.description, 'description', 'Biaya', 100);
    const { id: purchase_order_id, owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone } = order;
    return {
      party: { owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone },
      claimed: { type: 'cost', purchase_order_id, supplier_agreement_id: agreement?.id ?? null, expense_id: expense.id, description, amount },
      summary: `${description} untuk ${order.po_no}, ${rupiah(amount)}`,
      proof_url: expense.attachment_url ?? null,
      save: async () => undefined,
    };
  },
  release: async () => undefined,
};
