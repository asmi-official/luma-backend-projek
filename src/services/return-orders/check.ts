import { maskAccount } from '../../utils/document-check';
import type { DocumentCheck } from '../document-checks/types';
import { describeResolution, describeReturn, type ReturnForDocument } from './document';
import type { ReturnOrderStatus } from './model';
import { cashOf } from './offset';
import { findReturnForDocument } from './repository';

const describe = (status: ReturnOrderStatus): Pick<DocumentCheck, 'state' | 'status'> => {
  if (status === 'cancelled') return { state: 'cancelled', status: 'sudah dibatalkan' };
  return { state: 'official', status: status === 'done' ? 'tercatat resmi dan sudah selesai' : 'tercatat resmi' };
};

/** Return resmi seperti yang tersimpan, untuk yang memindai QR-nya. Usulan belum punya QR */
export const checkReturnOrder = async (check_code: string): Promise<DocumentCheck | null> => {
  const row = (await findReturnForDocument({ check_code })) as ReturnForDocument | null;
  if (!row?.approved_at) return null;
  const { seller, party, source_no, items, amount, proposed } = describeReturn(row);
  const side = row.type === 'sales' ? 'Penjual' : 'Pembeli';
  return {
    title: 'Return',
    no: row.return_no,
    ...describe(row.status),
    issuer: seller,
    facts: [
      { label: side, value: seller },
      { label: party.role, value: party.name },
      { label: 'Untuk', value: source_no },
      { label: 'Alasan', value: row.reason },
      { label: 'Penyelesaian', value: describeResolution(row) },
      ...(row.refund_account ? [{ label: 'Rekening', value: maskAccount(row.refund_account) }] : []),
    ],
    items,
    ...(amount !== null && { total: { label: Number(row.offset_amount) > 0 ? 'Nilai return' : 'Uang dikembalikan', amount } }),
    events: [
      { label: `Disetujui ${side.toLowerCase()}`, at: new Date(proposed.at) },
      { label: `Disetujui ${party.role.toLowerCase()}`, at: row.approved_at },
      ...(row.finished_at ? [{ label: row.resolution === 'replacement' ? 'Barang diganti' : cashOf(row) > 0 ? 'Uang kembali' : 'Tagihan dipotong', at: row.finished_at }] : []),
      ...(row.cancelled_at ? [{ label: 'Dibatalkan', at: row.cancelled_at }] : []),
    ],
  };
};
