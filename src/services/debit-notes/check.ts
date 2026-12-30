import type { DocumentCheck } from '../document-checks/types';
import { writeDay } from '../../utils/pdf';
import { formatQuantity } from '../../utils/quantity';
import type { DebitNoteStatus } from './model';
import { findDebitNote } from './repository';
import { agreementsOf, subjectOf } from './subject';

const STATES: Record<DebitNoteStatus, Pick<DocumentCheck, 'state' | 'status'>> = {
  proposed: { state: 'pending', status: 'belum disetujui supplier' },
  revising: { state: 'pending', status: 'belum disetujui supplier' },
  open: { state: 'official', status: 'resmi, belum lunas' },
  paid: { state: 'official', status: 'tercatat lunas' },
  cancelled: { state: 'cancelled', status: 'sudah dibatalkan' },
};

/** Debit note seperti yang tersimpan, untuk yang memindai QR-nya. Nama customer dan rekening tidak ikut */
export const checkDebitNote = async (check_code: string): Promise<DocumentCheck | null> => {
  const note = await findDebitNote({ check_code });
  if (!note) return null;
  const { company, promo, supplier_name, quantity, amount } = note;
  const { name, ref } = subjectOf(note);
  return {
    title: 'Debit note',
    no: note.note_no,
    ...STATES[note.status],
    issuer: company.company_name,
    facts: [
      { label: 'Penerbit', value: company.company_name },
      { label: 'Supplier', value: supplier_name },
      { label: 'Untuk', value: `${name}, ${ref}` },
      ...(promo ? [{ label: 'Promo disetujui', value: writeDay(promo.approved_at!) }] : agreementsOf(note).map(({ no, approved_at }) => ({ label: 'Kesepakatan', value: `${no}, disetujui ${writeDay(approved_at)}` }))),
      ...(promo && quantity !== null ? [{ label: 'Barang gratis', value: `${formatQuantity(quantity)} ${promo.free_product!.unit} ${promo.free_product!.name}` }] : []),
    ],
    items: [],
    total: { label: 'Total ditagih', amount },
    events: [
      { label: 'Diterbitkan', at: note.created_at },
      ...(note.approved_at ? [{ label: 'Disetujui supplier', at: note.approved_at }] : []),
      ...(note.paid_at ? [{ label: 'Lunas', at: note.paid_at }] : []),
      ...(note.cancelled_at ? [{ label: 'Dibatalkan', at: note.cancelled_at }] : []),
    ],
  };
};
