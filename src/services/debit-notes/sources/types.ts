import type { Transaction } from 'sequelize';
import type { JwtPayload } from '../../../utils/jwt';
import type { DebitNoteCreationAttributes } from '../model';
import type { DebitNoteInput } from '../types';

export type ClaimContext = {
  input: DebitNoteInput;
  /** Bukti yang sudah diperiksa isinya */
  proof: Express.Multer.File | null;
  /** Bukti di debit note yang sedang diubah, dipakai lagi kalau tidak ada yang baru */
  saved_proof: string | null;
  note_id: string;
  requester: JwtPayload;
};

type Party = Pick<DebitNoteCreationAttributes, 'company_id' | 'owner_id' | 'supplier_id' | 'supplier_name' | 'supplier_contact' | 'supplier_phone'>;
type Claimed = Pick<DebitNoteCreationAttributes, 'type' | 'amount'> &
  Partial<Pick<DebitNoteCreationAttributes, 'quantity' | 'unit_value' | 'trade_promo_id' | 'purchase_order_id' | 'supplier_agreement_id' | 'expense_id' | 'description'>>;

export type Prepared = {
  party: Party;
  claimed: Claimed;
  /** Ditulis di riwayat usulannya */
  summary: string;
  /** Pengeluaran yang sudah punya bukti tidak perlu mengunggah lagi */
  proof_url?: string | null;
  /** Menyimpan rinciannya, sesudah debit note-nya tercatat */
  save: () => Promise<void>;
};

/** Satu alasan menagih. Jumlahnya selalu dihitung server */
export type ClaimSource = {
  prepare: (context: ClaimContext, t: Transaction) => Promise<Prepared>;
  /** Yang tadinya diklaim bisa ditagih lagi di debit note lain */
  release: (note_id: string, t: Transaction) => Promise<unknown>;
};
