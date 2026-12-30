import { ConflictError, TooManyRequestsError } from '../../utils/app-error';
import { hitRateLimit } from '../../utils/rate-limit';
import type { AgreementEntry } from './model';

const ANSWERS_PER_MINUTE = 10;

type Tracked = { history: AgreementEntry[] };

/** Nomor usulannya. Bertambah setiap ada usulan atau permintaan ubah, jadi jawaban atas usulan lama ketahuan */
export const versionOf = ({ history }: Tracked): number => history.length;

const append = (type: AgreementEntry['type'], history: AgreementEntry[], by: string, text: string): AgreementEntry[] => [...history, { type, at: new Date().toISOString(), by, text }];

export const withProposal = (history: AgreementEntry[], by: string, text: string) => append('proposed', history, by, text);

export const withChangeRequest = (history: AgreementEntry[], by: string, text: string) => append('change_requested', history, by, text);

export const lastProposal = ({ history }: Tracked): AgreementEntry | undefined => history.filter(({ type }) => type === 'proposed').pop();

/** Yang diminta supplier, selama belum ada usulan barunya */
export const pendingChange = ({ history }: Tracked): AgreementEntry | null => {
  const last = history[history.length - 1];
  return last?.type === 'change_requested' ? last : null;
};

export const assertSameVersion = (row: Tracked, version: unknown): void => {
  if (version !== versionOf(row)) throw new ConflictError('Isinya baru saja diubah. Muat ulang halaman ini, lalu cek lagi');
};

/** Halaman supplier terbuka tanpa login, jadi percobaan berulang dibatasi per dokumen */
export const assertNotFlooding = (key: string): void => {
  const wait = hitRateLimit(key, ANSWERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
};
