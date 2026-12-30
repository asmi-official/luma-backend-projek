import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { notifyAgreement } from '../notifications/events';
import { requireText } from '../sales-orders/validation';
import { assertNotFlooding, assertSameVersion, lastProposal, pendingChange, versionOf, withChangeRequest } from '../trade-promos/agreement';
import { periodOf } from '../trade-promos/describe';
import type { AgreementAnswerInput } from '../trade-promos/types';
import { describeTerms, titleOf } from './describe';
import { KIND_LABEL } from './document';
import type SupplierAgreement from './model';
import { findAgreement, lockAgreement, updateAgreement } from './repository';
import { buildAgreementDocument, sendAgreementDocument } from './whatsapp';

const ANSWERED_BY = 'supplier';

/** Draf belum pernah dikirim, jadi link-nya belum ada */
const readAgreement = async (id: string, t?: Transaction): Promise<SupplierAgreement> => {
  const agreement = isUuid(id) ? await findAgreement({ id }, t) : null;
  if (!agreement || agreement.status === 'draft') throw new NotFoundError('Kesepakatan tidak ditemukan');
  return agreement;
};

/** Siapa pun yang punya link-nya bisa membukanya */
export const getPublicAgreementService = async (id: string) => {
  const agreement = await readAgreement(id);
  const { agreement_no, kind, status, proof_url, approved_at, approved_by, stopped_at, stop_reason, supplier_name, supplier_contact, company, created_at } = agreement;
  return {
    id,
    version: versionOf(agreement),
    agreement_no,
    kind,
    status,
    terms: describeTerms(agreement),
    period: status === 'active' ? periodOf(agreement) : null,
    proof_url,
    created_at,
    seller: { name: company.company_name, issued_by: lastProposal(agreement)?.by ?? null },
    supplier: { name: supplier_name, contact: supplier_contact },
    change_request: pendingChange(agreement)?.text ?? null,
    approved_at,
    approved_by,
    stopped_at,
    stop_reason,
  };
};

export const getPublicAgreementFileService = async (id: string) => buildAgreementDocument(await readAgreement(id));

/** Jawaban atas usulan yang sedang dilihatnya. Dikunci, supaya tidak menyetujui isi yang baru saja diganti */
const answer = async (id: string, version: unknown, save: (agreement: SupplierAgreement, t: Transaction) => Promise<void>) => {
  assertNotFlooding(`supplier-agreement:${id}`);
  await sequelize.transaction(async (t) => {
    await readAgreement(id, t);
    await lockAgreement(id, t);
    const agreement = await readAgreement(id, t);
    if (agreement.status !== 'proposed') throw new ConflictError(agreement.approved_at ? 'Kesepakatan ini sudah disetujui' : 'Kesepakatan ini sedang diubah atau sudah dibatalkan. Tunggu kabar berikutnya');
    assertSameVersion(agreement, version);
    await save(agreement, t);
  });
};

export const approvePublicAgreementService = async (id: string, input: AgreementAnswerInput = {}) => {
  const approved_by = requireText(input.name, 'name', 'Nama Anda', 100);
  await answer(id, input.version, async (agreement, t) => {
    await updateAgreement(id, { status: 'active', approved_at: new Date(), approved_by, updated_by: ANSWERED_BY }, t);
    const label = KIND_LABEL[agreement.kind];
    await notifyAgreement(agreement, { type: 'SUPPLIER_AGREEMENT_APPROVED', title: `${label} disetujui supplier`, message: `${approved_by} dari ${agreement.supplier_name} menyetujui ${titleOf(agreement)}.` }, t);
  });
  await sendAgreementDocument(id);
  return getPublicAgreementService(id);
};

export const requestAgreementChangeService = async (id: string, input: AgreementAnswerInput = {}) => {
  const name = requireText(input.name, 'name', 'Nama Anda', 100);
  const note = requireText(input.note, 'note', 'Permintaan Anda', 300);
  if (note.length < 3) throw invalid('note', 'Tulis yang ingin diubah');
  await answer(id, input.version, async (agreement, t) => {
    await updateAgreement(id, { status: 'revising', history: withChangeRequest(agreement.history, name, note), updated_by: ANSWERED_BY }, t);
    await notifyAgreement(agreement, { type: 'SUPPLIER_AGREEMENT_CHANGE', title: 'Supplier minta kesepakatan diubah', message: `${name} dari ${agreement.supplier_name} minta ${titleOf(agreement)} diubah: ${note}` }, t);
  });
  return getPublicAgreementService(id);
};
