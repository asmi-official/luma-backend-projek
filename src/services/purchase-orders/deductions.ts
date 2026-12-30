import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { rupiah } from '../../utils/pdf';

/** `name` = yang ditagih di debit note-nya, kosong untuk return */
export type Deduction = { kind: 'return' | 'debit_note'; id: string; no: string; name: string | null; amount: number };

/** Yang sudah memotong hutang PO ini, jumlahnya sama dengan purchase_orders.credit_amount. `until` = keadaan saat itu, untuk dokumen lama */
export const findDeductions = async (order_id: string, until: Date | null = null, t?: Transaction): Promise<Deduction[]> => {
  const rows = await sequelize.query<Omit<Deduction, 'amount'> & { amount: string }>(
    `SELECT kind, id, no, name, amount FROM (
       SELECT 'return' AS kind, r.id, r.return_no AS no, NULL AS name, r.offset_amount AS amount, r.approved_at AS at FROM return_orders r
         WHERE r.purchase_order_id = :order_id AND r.approved_at IS NOT NULL AND r.status <> 'cancelled' AND r.offset_amount > 0
       UNION ALL
       SELECT 'debit_note', n.id, n.note_no, COALESCE(p.name, CASE WHEN n.type = 'price' THEN 'Salah harga' ELSE n.description END), d.accepted_amount, d.decided_at
         FROM debit_note_payments d JOIN debit_notes n ON n.id = d.debit_note_id LEFT JOIN trade_promos p ON p.id = n.trade_promo_id
         WHERE d.purchase_order_id = :order_id AND d.status = 'accepted' AND d.method = 'offset'
     ) x WHERE CAST(:until AS timestamptz) IS NULL OR at <= :until ORDER BY at`,
    { replacements: { order_id, until }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
};

/** "Return RT/...", "Debit note DN/..., salah harga", dengan jumlah yang dipotong */
export const deductionFacts = (deductions: Deduction[]): { label: string; value: string }[] =>
  deductions.map(({ kind, no, name, amount }) => ({ label: kind === 'return' ? 'Dipotong return' : 'Dipotong debit note', value: `- ${rupiah(amount)}, ${[no, name].filter(Boolean).join(', ')}` }));
