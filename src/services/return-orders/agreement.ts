import { ConflictError } from '../../utils/app-error';
import { formatPacked, type Pack } from '../../utils/pack';
import type ReturnOrder from './model';
import type { ReturnHistoryEntry, ReturnOrderAttributes, ReturnOrderStatus } from './model';

type Goods = ({ name: string; quantity: number; unit: string } & Pack)[];

export const describeGoods = (goods: Goods): string => goods.map(({ name, quantity, unit, ...pack }) => `${name} ${formatPacked(quantity, unit, pack)}`).join(', ');

export const otherParty = ({ type }: Pick<ReturnOrder, 'type'>): 'customer' | 'supplier' => (type === 'sales' ? 'customer' : 'supplier');

/** Nomor usulannya. Bertambah setiap ada usulan atau permintaan ubah, jadi jawaban atas usulan lama ketahuan */
export const versionOf = ({ history }: Pick<ReturnOrder, 'history'>): number => history.length;

export const lastProposal = ({ history }: Pick<ReturnOrder, 'history'>): ReturnHistoryEntry | undefined => history.filter(({ type }) => type === 'proposed').pop();

type Proposal = { by: string; goods: Goods; rest?: Goods };

/** Usulan jumlah baru, yang harus disetujui lagi */
export const proposalFields = (history: ReturnHistoryEntry[], { by, goods, rest }: Proposal): Pick<ReturnOrderAttributes, 'status' | 'history'> => ({
  status: 'proposed',
  history: [...history, { type: 'proposed', at: new Date().toISOString(), by, text: describeGoods(goods), ...(rest?.length && { rest: describeGoods(rest) }) }],
});

export const changeRequestFields = (history: ReturnHistoryEntry[], by: string, text: string): Pick<ReturnOrderAttributes, 'status' | 'history'> => ({
  status: 'revising',
  history: [...history, { type: 'change_requested', at: new Date().toISOString(), by, text }],
});

const STATUS_MESSAGES: Record<ReturnOrderStatus, (party: string) => string> = {
  proposed: (party) => `Return ini belum resmi, masih menunggu persetujuan ${party}`,
  revising: (party) => `Return ini belum resmi, ${party} minta jumlahnya diubah`,
  open: () => 'Return ini sudah resmi, jadi isinya terkunci. Kalau ada yang berubah, batalkan lalu buat yang baru',
  done: () => 'Return ini sudah selesai',
  cancelled: () => 'Return ini sudah dibatalkan',
};

export const assertReturnStatus = (current: ReturnOrder, ...allowed: ReturnOrderStatus[]): void => {
  if (!allowed.includes(current.status)) throw new ConflictError(STATUS_MESSAGES[current.status](otherParty(current)));
};
