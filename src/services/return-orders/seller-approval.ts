import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { signerName } from '../delivery-orders/lock';
import { assertReturnStatus } from './agreement';
import { lockReturnSource, makeOfficial, needsAccount } from './approval';
import type { ReturnForDocument } from './document';
import { saveReturnFile } from './lock';
import type ReturnOrder from './model';
import { refreshOffset } from './offset';
import { findReturnForDocument } from './repository';
import type { ApprovalInput } from './types';
import { parseApproval } from './validation';
import { buildReturnDocument, resendReturnDocument, sendReturnDocument } from './whatsapp';

/** Membaca return milik peminta; berbeda untuk return penjualan dan pembelian */
export type ReadReturn = (id: string, requester: JwtPayload, t: Transaction) => Promise<ReturnOrder>;

/** Setuju lewat chat, telepon, atau bertemu langsung. Tanpa bukti, return tidak bisa jadi resmi */
export const recordApproval = async (read: ReadReturn, id: string, input: ApprovalInput | undefined, file: Express.Multer.File | undefined, requester: JwtPayload): Promise<void> => {
  const proof = parseEvidence(file, 'proof', 'Bukti persetujuan', 'bukti-persetujuan');
  await sequelize.transaction(async (t) => {
    await lockReturnSource(await read(id, requester, t), t);
    const current = await refreshOffset(await read(id, requester, t), t);
    assertReturnStatus(current, 'proposed');
    const approval = parseApproval(input, needsAccount(current));
    await makeOfficial(
      current,
      { ...approval, approval_proof_url: await saveReturnFile(proof, id, requester, t), approval_recorded_by: await signerName(requester, t), updated_by: requester.email },
      t
    );
  });
  await sendReturnDocument(id);
};

export const resendDocument = async (read: ReadReturn, id: string, requester: JwtPayload): Promise<void> => {
  assertReturnStatus(await sequelize.transaction((t) => read(id, requester, t)), 'proposed', 'open', 'done');
  await resendReturnDocument(id);
};

export const getReturnFile = async (read: ReadReturn, id: string, requester: JwtPayload) => {
  await sequelize.transaction((t) => read(id, requester, t));
  return buildReturnDocument(await refreshOffset((await findReturnForDocument({ id })) as ReturnForDocument));
};
