import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { isUuid } from '../../utils/quantity';
import { notifyTradePromo } from '../notifications/events';
import { requireText } from '../sales-orders/validation';
import { withClaims } from '../trade-promo-usages/claim';
import { findUsages } from '../trade-promo-usages/repository';
import { assertNotFlooding, assertSameVersion, lastProposal, pendingChange, versionOf, withChangeRequest } from './agreement';
import { describeBenefit, describeTerms, periodOf } from './describe';
import type TradePromo from './model';
import { findTradePromo, lockTradePromo, updateTradePromo } from './repository';
import type { AgreementAnswerInput } from './types';
import { buildPromoDocument, sendPromoDocument } from './whatsapp';

const ANSWERED_BY = 'supplier';

/** Draf dan promo yang ditanggung sendiri bukan urusan supplier, jadi link-nya tidak pernah ada */
const readPromo = async (id: string, t?: Transaction): Promise<TradePromo> => {
  const promo = isUuid(id) ? await findTradePromo({ id, funded_by: 'supplier' }, t) : null;
  if (!promo || promo.status === 'draft') throw new NotFoundError('Promo tidak ditemukan');
  return promo;
};

/** Siapa pun yang punya link-nya bisa membukanya. Harga jual, nomor WhatsApp, dan alamat customer tidak ikut */
export const getPublicPromoService = async (id: string) => {
  const promo = await readPromo(id);
  const usages = promo.approved_at ? await withClaims(promo, await findUsages({ trade_promo_id: promo.id })) : [];
  const used = usages.filter(({ claim }) => claim.state !== 'cancelled');
  const spent = used.reduce((sum, row) => sum + (promo.form === 'goods' ? row.covered_quantity : row.covered_amount), 0);
  const { promo_no, name, status, form, budget, products, free_product, approved_at, approved_by, stopped_at, stop_reason, supplier_name, supplier_contact, company } = promo;
  return {
    id,
    version: versionOf(promo),
    promo_no,
    name,
    status,
    form,
    benefit: describeBenefit(promo),
    terms: describeTerms(promo),
    period: status === 'active' ? periodOf(promo) : null,
    unit: products[0]!.unit,
    free_unit: free_product?.unit ?? null,
    seller: { name: company.company_name, issued_by: lastProposal(promo)?.by ?? null },
    supplier: { name: supplier_name, contact: supplier_contact },
    change_request: pendingChange(promo)?.text ?? null,
    approved_at,
    approved_by,
    stopped_at,
    stop_reason,
    report: { spent, rest: budget === null ? null : Math.max(0, budget - spent) },
    usages: used.map(({ id: usage_id, so_no, customer, used_at, bought_quantity, covered_amount, covered_quantity }) => ({
      id: usage_id,
      so_no,
      customer,
      used_at,
      bought_quantity,
      ...(form === 'goods' ? { free_quantity: covered_quantity } : { discount: covered_amount }),
    })),
  };
};

export const getPublicPromoFileService = async (id: string, kind: 'letter' | 'report') => {
  const promo = await readPromo(id);
  if (kind === 'report' && !promo.approved_at) throw new ConflictError('Laporannya ada sesudah promo ini disetujui');
  return buildPromoDocument(promo, kind);
};

/** Jawaban atas usulan yang sedang dilihatnya. Dikunci, supaya tidak menyetujui isi yang baru saja diganti */
const answer = async (id: string, version: unknown, save: (promo: TradePromo, t: Transaction) => Promise<void>) => {
  assertNotFlooding(`trade-promo:${id}`);
  await sequelize.transaction(async (t) => {
    await readPromo(id, t);
    await lockTradePromo(id, t);
    const promo = await readPromo(id, t);
    if (promo.status !== 'proposed') throw new ConflictError(promo.approved_at ? 'Promo ini sudah disetujui' : 'Promo ini sedang diubah atau sudah dibatalkan. Tunggu kabar berikutnya');
    assertSameVersion(promo, version);
    await save(promo, t);
  });
};

export const approvePublicPromoService = async (id: string, input: AgreementAnswerInput = {}) => {
  const approved_by = requireText(input.name, 'name', 'Nama Anda', 100);
  await answer(id, input.version, async (promo, t) => {
    await updateTradePromo(id, { status: 'active', approved_at: new Date(), approved_by, updated_by: ANSWERED_BY }, t);
    await notifyTradePromo(promo, { type: 'TRADE_PROMO_APPROVED', title: 'Promo disetujui supplier', message: `${approved_by} dari ${promo.supplier_name} menyetujui ${promo.name}. Promonya sudah bisa dipakai di Sales Order sesuai tanggalnya.` }, t);
  });
  await sendPromoDocument(id);
  return getPublicPromoService(id);
};

export const requestPromoChangeService = async (id: string, input: AgreementAnswerInput = {}) => {
  const name = requireText(input.name, 'name', 'Nama Anda', 100);
  const note = requireText(input.note, 'note', 'Permintaan Anda', 300);
  if (note.length < 3) throw invalid('note', 'Tulis yang ingin diubah');
  await answer(id, input.version, async (promo, t) => {
    await updateTradePromo(id, { status: 'revising', history: withChangeRequest(promo.history, name, note), updated_by: ANSWERED_BY }, t);
    await notifyTradePromo(promo, { type: 'TRADE_PROMO_CHANGE', title: 'Supplier minta promo diubah', message: `${name} dari ${promo.supplier_name} minta ${promo.name} diubah: ${note}` }, t);
  });
  return getPublicPromoService(id);
};

/** Haknya supplier: promonya berhenti untuk pesanan baru. Yang sudah dipakai tetap ditanggungnya */
export const stopPublicPromoService = async (id: string, input: AgreementAnswerInput = {}) => {
  const stopped_by = requireText(input.name, 'name', 'Nama Anda', 100);
  const stop_reason = requireText(input.note, 'note', 'Alasan', 200);
  assertNotFlooding(`trade-promo:${id}`);
  await sequelize.transaction(async (t) => {
    await readPromo(id, t);
    await lockTradePromo(id, t);
    const promo = await readPromo(id, t);
    if (promo.status !== 'active') throw new ConflictError('Promo ini tidak sedang berjalan');
    await updateTradePromo(id, { status: 'stopped', stopped_at: new Date(), stopped_by, stop_reason, updated_by: ANSWERED_BY }, t);
    await notifyTradePromo(promo, { type: 'TRADE_PROMO_STOPPED', title: 'Promo dihentikan supplier', message: `${stopped_by} dari ${promo.supplier_name} menghentikan ${promo.name}: ${stop_reason}. Pesanan yang sudah memakainya tetap bisa diklaim.` }, t);
  });
  await sendPromoDocument(id);
  return getPublicPromoService(id);
};
