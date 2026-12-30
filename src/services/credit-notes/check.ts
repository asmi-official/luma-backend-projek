import type { DocumentCheck } from '../document-checks/types';
import type { CreditNoteStatus } from './model';
import { typeLabel } from './prepare';
import { findCreditNote } from './repository';

const PENDING = { state: 'pending', status: 'belum disetujui customer' } as const;
const STATES: Record<CreditNoteStatus, Pick<DocumentCheck, 'state' | 'status'>> = {
  review: PENDING,
  proposed: PENDING,
  revising: PENDING,
  transfer: { state: 'official', status: 'resmi, menunggu transfer' },
  balance: { state: 'official', status: 'resmi' },
  done: { state: 'official', status: 'resmi' },
  cancelled: { state: 'cancelled', status: 'sudah dibatalkan' },
};

/** Credit note seperti yang tersimpan, untuk yang memindai QR-nya. Nomor WhatsApp dan rekening customer tidak ikut */
export const checkCreditNote = async (check_code: string): Promise<DocumentCheck | null> => {
  const note = await findCreditNote({ check_code });
  if (!note) return null;
  return {
    title: 'Credit note',
    no: note.note_no,
    ...STATES[note.status],
    issuer: note.company.company_name,
    facts: [
      { label: 'Penerbit', value: note.company.company_name },
      { label: 'Customer', value: note.customer_name },
      { label: 'Untuk pesanan', value: note.sales_order.so_no },
      { label: 'Alasan', value: typeLabel(note.type) },
    ],
    items: [],
    total: { label: 'Total potongan', amount: Number(note.amount) },
    events: [
      { label: 'Diterbitkan', at: note.created_at },
      ...(note.approved_at ? [{ label: 'Disetujui customer', at: note.approved_at }] : []),
      ...(note.cancelled_at ? [{ label: 'Dibatalkan', at: note.cancelled_at }] : []),
    ],
  };
};
