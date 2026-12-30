import type DebitNote from './model';

type Billed = Pick<DebitNote, 'amount' | 'unit_value' | 'payments'>;

export const paidAmount = ({ payments }: Pick<Billed, 'payments'>): number => payments.reduce((sum, { accepted_amount }) => sum + (accepted_amount ?? 0), 0);

export const remainingAmount = (note: Billed): number => Math.max(0, note.amount - paidAmount(note));

/** Barang yang masih bisa dipakai mengganti. null untuk klaim potongan uang */
export const remainingQuantity = (note: Billed): number | null => (note.unit_value === null ? null : Math.floor(remainingAmount(note) / note.unit_value));

export const waitingPayment = ({ payments }: Pick<Billed, 'payments'>) => payments.find(({ status }) => status === 'waiting') ?? null;
