import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { wibDate } from '../../utils/time';
import { assertUuid } from '../../utils/quantity';
import { assertBranchAccess, getAllowedBranchIds, resolveOwnerId } from '../access/service';
import { findClaimableGoods } from '../debit-note-items/repository';
import type { DebitNoteType } from '../debit-notes/model';
import { parseNoteType } from '../debit-notes/validation';
import { readClaim } from '../trade-promo-usages/claim';
import { findReturnedGoods, findUsages } from '../trade-promo-usages/repository';
import TradePromo from '../trade-promos/model';

/** Promo dan kesepakatan dibaca sebagai satu daftar, dengan tipe yang sama seperti debit note-nya */
const ALL = `
  SELECT p.id, CASE WHEN p.form = 'goods' THEN 'bonus' ELSE 'promo' END AS type, p.promo_no AS no, p.name, p.supplier_name, p.starts_on, p.ends_on, p.claim_until,
    p.status, p.approved_at, p.created_at, p.owner_id, p.company_id
  FROM trade_promos p
  UNION ALL
  SELECT a.id, a.kind, a.agreement_no, CASE WHEN a.kind = 'cost' THEN a.name ELSE (SELECT string_agg(x.name, ', ' ORDER BY x.place) FROM (SELECT e ->> 'name' AS name, place FROM jsonb_array_elements(a.prices) WITH ORDINALITY AS l (e, place)) x) END,
    a.supplier_name, a.starts_on, a.ends_on, NULL, a.status, a.approved_at, a.created_at, a.owner_id, a.company_id
  FROM supplier_agreements a`;

const STAGES = {
  waiting: `r.status IN ('draft', 'waiting_owner', 'proposed', 'revising')`,
  running: `r.status = 'active' AND r.ends_on >= CAST(:today AS date)`,
  history: `(r.status IN ('stopped', 'cancelled') OR (r.status = 'active' AND r.ends_on < CAST(:today AS date)))`,
} as const;
type Stage = keyof typeof STAGES;

type Row = {
  id: string;
  type: DebitNoteType;
  no: string;
  name: string;
  /** Kosong untuk promo yang ditanggung sendiri */
  supplier_name: string | null;
  starts_on: string;
  ends_on: string;
  claim_until: string | null;
  status: string;
  company_id: string;
};
export type Claimable = { amount: number; quantity: number | null; unit: string | null };
export type AgreementListQuery = { company_id?: string; type?: string; stage?: string; search?: string };

const oneOf = <T extends string>(value: string | undefined, field: string, known: readonly T[]): T | undefined => {
  if (!value) return undefined;
  const found = known.find((option) => option === value);
  if (!found) throw invalid(field, `Pilihan harus salah satu dari: ${known.join(', ')}`);
  return found;
};

const readBranches = async (requester: JwtPayload, company_id: string | undefined, t: Transaction): Promise<string[] | null> => {
  if (!company_id) return getAllowedBranchIds(requester, t);
  await assertBranchAccess(requester, assertUuid(company_id, 'company_id', 'Cabang'), t);
  return [company_id];
};

/** Yang sudah bisa ditagih sekarang, untuk semua promo di satu halaman sekaligus */
const claimablePromos = async (rows: Row[], t: Transaction): Promise<[string, Claimable][]> => {
  const ids = rows.filter(({ type, claim_until }) => (type === 'promo' || type === 'bonus') && claim_until !== null && claim_until >= wibDate(new Date())).map(({ id }) => id);
  if (ids.length === 0) return [];
  const promos = await TradePromo.findAll({ where: { id: ids }, transaction: t });
  const usages = await findUsages({ trade_promo_id: ids, debit_note_id: null }, t);
  const returned = await findReturnedGoods(usages.map(({ sales_order_id }) => sales_order_id), t);
  return promos.map((promo) => {
    const ready = usages.filter(({ trade_promo_id }) => trade_promo_id === promo.id).map((usage) => readClaim(promo, usage, returned)).filter(({ state }) => state === 'ready');
    const sum = (pick: 'amount' | 'quantity') => ready.reduce((total, claim) => total + claim[pick], 0);
    return [promo.id, { amount: sum('amount'), quantity: promo.form === 'goods' ? sum('quantity') : null, unit: promo.free_product?.unit ?? null }];
  });
};

const claimablePrices = async (rows: Row[], t: Transaction): Promise<[string, Claimable][]> => {
  const prices = rows.filter(({ type }) => type === 'price');
  if (prices.length === 0) return [];
  const goods = await findClaimableGoods({ company_ids: [...new Set(prices.map(({ company_id }) => company_id))] }, { onlyDearer: true }, t);
  return prices.map(({ id }) => {
    const amount = goods.filter(({ agreement_id }) => agreement_id === id).reduce((sum, { quantity, billed_price, agreed_price }) => sum + Math.round(quantity * (billed_price - agreed_price!)), 0);
    return [id, { amount, quantity: null, unit: null }];
  });
};

export const getAgreementsService = (requester: JwtPayload, { company_id, search, ...query }: AgreementListQuery, page: number, limit: number) => {
  const type = parseNoteType(query.type);
  const stage = oneOf(query.stage, 'stage', Object.keys(STAGES) as Stage[]);
  return sequelize.transaction(async (t) => {
    const branches = await readBranches(requester, company_id, t);
    const conditions = [
      'r.owner_id = :owner_id',
      ...(branches ? ['r.company_id = ANY(ARRAY[:branches]::uuid[])'] : []),
      ...(type ? ['r.type = :type'] : []),
      ...(stage ? [STAGES[stage]] : []),
      ...(search?.trim() ? ['(r.no ILIKE :pattern OR r.name ILIKE :pattern OR r.supplier_name ILIKE :pattern)'] : []),
    ].join(' AND ');
    const replacements = {
      owner_id: await resolveOwnerId(requester, t),
      branches: branches?.length ? branches : [null],
      type: type ?? null,
      today: wibDate(new Date()),
      pattern: `%${(search ?? '').trim().replace(/[\\%_]/g, '\\$&')}%`,
      limit,
      offset: (page - 1) * limit,
    };
    const rows = await sequelize.query<Row & { total: number }>(
      `SELECT r.id, r.type, r.no, r.name, r.supplier_name, r.starts_on::text, r.ends_on::text, r.claim_until::text, r.status, r.company_id, COUNT(*) OVER ()::int AS total
       FROM (${ALL}) r WHERE ${conditions} ORDER BY r.created_at DESC, r.id LIMIT :limit OFFSET :offset`,
      { replacements, type: QueryTypes.SELECT, transaction: t }
    );
    const claimable = new Map([...(await claimablePromos(rows, t)), ...(await claimablePrices(rows, t))]);
    return { rows: rows.map(({ total: _total, ...row }) => ({ ...row, claimable: claimable.get(row.id) ?? null })), count: rows[0]?.total ?? 0 };
  });
};
