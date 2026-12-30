import { rupiah, writeDay } from '../../utils/pdf';
import type DebitNote from './model';

type Subject = Pick<DebitNote, 'type' | 'promo' | 'purchase_order' | 'agreement' | 'items' | 'description'>;
export type Basis = { id: string; no: string; approved_at: Date; approved_by: string };

/** Yang ditagih, untuk kalimat dan dokumen: "Promo Rose", "Salah harga", atau "Ongkir ke gudang" */
export const subjectOf = ({ type, promo, purchase_order, description }: Subject): { name: string; ref: string } => {
  if (promo) return { name: promo.name, ref: promo.promo_no };
  return { name: type === 'price' ? 'Salah harga' : description!, ref: purchase_order!.po_no };
};

/** Kesepakatan yang menjadi dasarnya, masing-masing sekali. Kosong kalau dasarnya hanya bukti yang diunggah */
export const agreementsOf = ({ agreement, items }: Pick<Subject, 'agreement' | 'items'>): Basis[] => {
  const all = [agreement, ...items.map((item) => item.agreement)].filter((row) => row !== null);
  return [...new Map(all.map(({ id, agreement_no, approved_at, approved_by }) => [id, { id, no: agreement_no, approved_at: approved_at!, approved_by: approved_by! }])).values()];
};

/** "promo *Rose*", untuk pesan WhatsApp ke supplier */
export const describeClaim = (note: Subject): string => {
  const { name, ref } = subjectOf(note);
  if (note.promo) return `klaim promo *${name}*`;
  return note.type === 'price' ? `debit note salah harga untuk *${ref}*` : `debit note *${name}* untuk *${ref}*`;
};

export const describeBasis = (note: Subject): string => {
  if (note.promo) return `Promonya Anda setujui di ${note.promo.promo_no}.`;
  const agreements = agreementsOf(note);
  return agreements.length > 0 ? `Dasarnya ${agreements.map(({ no, approved_at }) => `${no} yang Anda setujui ${writeDay(approved_at)}`).join(' dan ')}.` : 'Buktinya bisa dilihat di link.';
};

/** Biaya yang dibayar lebih dulu dan paling banyak yang ditanggung supplier */
export const costFacts = ({ expense, agreement }: Pick<DebitNote, 'expense' | 'agreement'>): { label: string; value: string }[] =>
  expense
    ? [
        { label: 'Dibayar lebih dulu', value: `${rupiah(Number(expense.total_amount))}, ${writeDay(new Date(`${expense.purchase_date}T00:00:00+07:00`))}` },
        ...(agreement?.max_amount ? [{ label: 'Ditanggung supplier', value: `Paling banyak ${rupiah(Number(agreement.max_amount))} per PO` }] : []),
      ]
    : [];
