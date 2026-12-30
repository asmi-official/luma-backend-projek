import type { DocumentCheck } from '../document-checks/types';
import { describeTerms } from './describe';
import { KIND_LABEL } from './document';
import type SupplierAgreement from './model';
import { findAgreement } from './repository';

const describeState = ({ status, approved_at }: SupplierAgreement): Pick<DocumentCheck, 'state' | 'status'> => {
  if (status === 'cancelled') return { state: 'cancelled', status: 'sudah dibatalkan' };
  if (status === 'stopped') return { state: 'cancelled', status: 'sudah dihentikan' };
  return approved_at ? { state: 'official', status: 'resmi, disetujui kedua pihak' } : { state: 'pending', status: 'belum disetujui' };
};

/** Kesepakatan seperti yang tersimpan, untuk yang memindai QR-nya */
export const checkSupplierAgreement = async (check_code: string): Promise<DocumentCheck | null> => {
  const agreement = await findAgreement({ check_code });
  if (!agreement) return null;
  const issuer = agreement.company.company_name;
  return {
    title: KIND_LABEL[agreement.kind].replace('Harga', 'harga').replace('Biaya', 'biaya'),
    no: agreement.agreement_no,
    ...describeState(agreement),
    issuer,
    facts: [{ label: 'Penerbit', value: issuer }, { label: 'Supplier', value: agreement.supplier_name }, ...describeTerms(agreement)],
    items: [],
    events: [
      { label: 'Dibuat', at: agreement.created_at },
      ...(agreement.approved_at ? [{ label: 'Disetujui', at: agreement.approved_at }] : []),
      ...(agreement.stopped_at ? [{ label: agreement.status === 'stopped' ? 'Dihentikan' : 'Dibatalkan', at: agreement.stopped_at }] : []),
    ],
  };
};
