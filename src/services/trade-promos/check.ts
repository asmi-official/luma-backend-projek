import type { DocumentCheck } from '../document-checks/types';
import { describeTerms } from './describe';
import type TradePromo from './model';
import { findTradePromo } from './repository';

const describeState = ({ status, approved_at }: TradePromo): Pick<DocumentCheck, 'state' | 'status'> => {
  if (status === 'cancelled') return { state: 'cancelled', status: 'sudah dibatalkan' };
  if (status === 'stopped') return { state: 'cancelled', status: 'sudah dihentikan' };
  return approved_at ? { state: 'official', status: 'resmi, disetujui kedua pihak' } : { state: 'pending', status: 'belum disetujui' };
};

/** Surat Promo seperti yang tersimpan, untuk yang memindai QR-nya. Nama customer tertentu tidak ikut */
export const checkTradePromo = async (check_code: string): Promise<DocumentCheck | null> => {
  const promo = await findTradePromo({ check_code });
  if (!promo) return null;
  const issuer = promo.company.company_name;
  return {
    title: 'Surat promo',
    no: promo.promo_no,
    ...describeState(promo),
    issuer,
    facts: [
      { label: 'Penerbit', value: issuer },
      { label: 'Ditanggung', value: promo.supplier_name ?? 'Sendiri' },
      { label: 'Promo', value: promo.name },
      ...describeTerms({ ...promo.get(), value: promo.value, budget: promo.budget, max_per_customer: promo.max_per_customer, customers: null }).filter(({ label }) => label !== 'Boleh untuk'),
    ],
    items: [],
    events: [
      { label: 'Dibuat', at: promo.created_at },
      ...(promo.approved_at ? [{ label: 'Disetujui', at: promo.approved_at }] : []),
      ...(promo.stopped_at ? [{ label: promo.status === 'stopped' ? 'Dihentikan' : 'Dibatalkan', at: promo.stopped_at }] : []),
    ],
  };
};
