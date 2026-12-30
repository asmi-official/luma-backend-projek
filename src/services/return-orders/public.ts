import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { AppError, ConflictError, invalid, NotFoundError, TooManyRequestsError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { hitRateLimit } from '../../utils/rate-limit';
import { notifyReturnAnswer } from '../notifications/events';
import { requireText } from '../sales-orders/validation';
import { assertReturnStatus, changeRequestFields, versionOf } from './agreement';
import { lockReturnSource, makeOfficial, needsAccount } from './approval';
import { describeReturn, type ReturnForDocument } from './document';
import { cashOf, refreshOffset } from './offset';
import { findReturnForDocument, updateReturnOrder } from './repository';
import type { PublicAnswerInput } from './types';
import { parseApproval } from './validation';
import { buildReturnDocument, sendReturnDocument } from './whatsapp';

const ANSWERS_PER_MINUTE = 10;

const readReturn = async (id: string, t?: Transaction): Promise<ReturnForDocument> => {
  const found = isUuid(id) ? await findReturnForDocument({ id }, t) : null;
  if (!found) throw new NotFoundError('Return tidak ditemukan');
  return refreshOffset(found as ReturnForDocument, t);
};

/** Yang perlu diketahui customer atau supplier. Siapa pun yang punya link-nya bisa membukanya, jadi nomor WhatsApp dan alamat tidak ikut */
export const getPublicReturnService = async (id: string) => {
  const row = await readReturn(id);
  const { seller, party, source_no, items, amount, proposed } = describeReturn(row);
  const { return_no, type, kind, status, resolution, reason, photo_url, refund_account, refund_proof_url, approved_by, approved_at, finished_at, cancelled_at, cancel_reason, history } = row;
  return {
    id: row.id,
    version: versionOf(row),
    return_no,
    type,
    kind,
    status,
    resolution,
    reason,
    photo_url,
    seller: { name: seller, approved_by: proposed.by, approved_at: proposed.at },
    party: { name: party.name, contact: party.contact, approved_by, approved_at },
    source_no,
    items,
    refund_amount: amount,
    offset_amount: Number(row.offset_amount),
    cash_amount: cashOf(row),
    kept_items: proposed.rest ?? null,
    needs_account: needsAccount(row),
    refund_account,
    refund_proof_url,
    change_request: status === 'revising' ? history[history.length - 1]!.text : null,
    finished_at,
    cancelled_at,
    cancel_reason,
  };
};

export const getPublicReturnFileService = async (id: string) => buildReturnDocument(await readReturn(id));

/** Jawaban atas usulan yang sedang dilihatnya. Dikunci, supaya tidak menyetujui jumlah yang baru saja diganti penjual */
const answer = async (id: string, version: unknown, save: (row: ReturnForDocument, t: Transaction) => Promise<void>) => {
  const wait = hitRateLimit(`return-order:${id}`, ANSWERS_PER_MINUTE);
  if (wait > 0) throw new TooManyRequestsError(`Terlalu sering mencoba. Coba lagi dalam ${wait} detik.`, wait);
  await sequelize.transaction(async (t) => {
    await lockReturnSource(await readReturn(id, t), t);
    const row = await readReturn(id, t);
    assertReturnStatus(row, 'proposed');
    if (version !== versionOf(row)) throw new ConflictError('Usulannya baru saja diubah. Muat ulang halaman ini, lalu cek jumlahnya lagi');
    await save(row, t);
  });
};

const ANSWERED_BY = { sales: 'pelanggan', purchase: 'supplier' } as const;

export const approvePublicReturnService = async (id: string, input: PublicAnswerInput = {}) => {
  await answer(id, input.version, async (row, t) => {
    await makeOfficial(row, { ...parseApproval(input, needsAccount(row)), updated_by: ANSWERED_BY[row.type] }, t);
    await notifyReturnAnswer(row, { type: 'RETURN_APPROVED', title: 'Return disetujui', message: `${input.name} menyetujui ${row.return_no}. Return ini sudah resmi.` }, t);
  }).catch(async (err: unknown) => {
    const row = await readReturn(id);
    // stoknya sudah terpakai. Supplier tidak perlu tahu isi gudang usaha ini, penjuallah yang perlu mengubah jumlahnya
    if (row.type !== 'purchase' || row.status !== 'proposed' || !(err instanceof AppError) || !/^Stok /.test(err.message)) throw err;
    await sequelize.transaction((t) => notifyReturnAnswer(row, { type: 'RETURN_CHANGE_REQUESTED', title: 'Return belum bisa disetujui', message: `Supplier ingin menyetujui ${row.return_no}, tetapi ${err.message}. Ubah jumlahnya dulu.` }, t));
    throw new ConflictError(`Jumlahnya perlu diperbaiki ${describeReturn(row).seller} dulu. Mereka sudah dikabari`);
  });
  await sendReturnDocument(id);
  return getPublicReturnService(id);
};

export const requestReturnChangeService = async (id: string, input: PublicAnswerInput = {}) => {
  const name = requireText(input.name, 'name', 'Nama Anda', 100);
  const note = requireText(input.note, 'note', 'Permintaan Anda', 300);
  if (note.length < 3) throw invalid('note', 'Tulis yang ingin diubah');
  await answer(id, input.version, async (row, t) => {
    await updateReturnOrder(id, { ...changeRequestFields(row.history, name, note), updated_by: ANSWERED_BY[row.type] }, t);
    await notifyReturnAnswer(row, { type: 'RETURN_CHANGE_REQUESTED', title: 'Return minta diubah', message: `${name} minta ${row.return_no} diubah: ${note}` }, t);
  });
  return getPublicReturnService(id);
};
