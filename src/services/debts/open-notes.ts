import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import type { DebitNoteType } from '../debit-notes/model';

/** checking = supplier memilih memotong PO ini dan pihak usaha belum mengeceknya, unanswered = supplier belum mengganti apa pun */
export type OpenNote = {
  order_id: string;
  id: string;
  note_no: string;
  type: DebitNoteType;
  name: string;
  state: 'checking' | 'unanswered';
  amount: number;
  /** Potongan yang menunggu dicek */
  payment_id: string | null;
  proof_url: string | null;
  sent_by: string | null;
};

/**
 * Debit note yang masih bisa memotong hutang PO-PO ini. Yang dibuat untuk satu PO hanya muncul di PO itu selama belum lunas; klaim promo
 * tidak terikat PO, jadi muncul di semua hutang ke supplier-nya. Yang sedang diganti dengan cara lain tidak ikut.
 */
export const findOpenNotes = async (order_ids: string[], t: Transaction): Promise<OpenNote[]> => {
  if (order_ids.length === 0) return [];
  const rows = await sequelize.query<Omit<OpenNote, 'amount'> & { amount: string }>(
    `SELECT o.id AS order_id, n.id, n.note_no, n.type, COALESCE(p.name, CASE WHEN n.type = 'price' THEN 'Salah harga' ELSE n.description END) AS name,
       CASE WHEN w.id IS NULL THEN 'unanswered' ELSE 'checking' END AS state,
       COALESCE(w.amount, n.amount - COALESCE((SELECT SUM(d.accepted_amount) FROM debit_note_payments d WHERE d.debit_note_id = n.id AND d.status = 'accepted'), 0)) AS amount,
       w.id AS payment_id, w.proof_url, w.sent_by
     FROM purchase_orders o
     JOIN debit_notes n ON n.supplier_id = o.supplier_id AND n.company_id = o.company_id AND n.status IN ('proposed', 'revising', 'open')
     LEFT JOIN trade_promos p ON p.id = n.trade_promo_id
     LEFT JOIN debit_note_payments w ON w.debit_note_id = n.id AND w.status = 'waiting'
     LEFT JOIN purchase_orders own ON own.id = n.purchase_order_id AND own.paid_at IS NULL AND own.status <> 'cancelled'
     WHERE o.id IN (:order_ids) AND CASE WHEN w.id IS NULL THEN COALESCE(own.id, o.id) = o.id ELSE w.purchase_order_id = o.id END
     ORDER BY (w.id IS NULL), n.created_at`,
    { replacements: { order_ids }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
};

/** Yang paling perlu diperhatikan di satu baris daftar hutang */
export const summarizeNotes = (notes: OpenNote[]) => {
  const checking = notes.filter(({ state }) => state === 'checking');
  const shown = checking.length > 0 ? checking : notes;
  return shown.length > 0 ? { state: shown[0]!.state, count: shown.length, amount: shown.reduce((sum, { amount }) => sum + amount, 0) } : null;
};
