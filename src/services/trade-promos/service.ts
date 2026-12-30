import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, branchScope, resolveBranch, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { assertOwner } from '../customer-credits/service';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumber } from '../naming-series/service';
import { notifyTradePromo } from '../notifications/events';
import { findProductsByIds } from '../products/repository';
import { parseReason } from '../sales-orders/validation';
import { findSupplierById } from '../suppliers/repository';
import { withClaims } from '../trade-promo-usages/claim';
import { findUsages } from '../trade-promo-usages/repository';
import { OWNER_ROLE } from '../users/model';
import { pendingChange, versionOf, withProposal } from './agreement';
import { describeBenefit, periodOf } from './describe';
import type TradePromo from './model';
import type { PromoProduct, TradePromoAttributes, TradePromoStatus } from './model';
import { createTradePromo, findAllTradePromos, findTradePromo, lockTradePromo, searchPromos, sumUsed, updateTradePromo, type PromoUsed } from './repository';
import type { TradePromoInput, TradePromoListQuery } from './types';
import { parsePromoStage, parseTradePromo, type ParsedPromo } from './validation';
import { buildPromoDocument, resendPromoDocument, sendPromoDocument } from './whatsapp';

const NOT_FOUND = 'Promo tidak ditemukan';

export const readOwnPromo = async (id: string, requester: JwtPayload, t: Transaction): Promise<TradePromo> => {
  const owner_id = await resolveOwnerId(requester, t);
  const promo = await findTradePromo({ id: assertUuid(id, 'id', 'Promo'), owner_id }, t);
  if (!promo) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, promo.company_id, t, NOT_FOUND);
  return promo;
};

/** Dikunci lalu dibaca ulang, supaya jawaban supplier atau SO yang baru saja memakainya ikut terbaca */
export const lockOwnPromo = async (id: string, requester: JwtPayload, t: Transaction): Promise<TradePromo> => {
  await readOwnPromo(id, requester, t);
  await lockTradePromo(id, t);
  return readOwnPromo(id, requester, t);
};

const toView = (promo: TradePromo, used: PromoUsed) => {
  const { check_code: _code, last_reported_on: _reported, last_reminded_on: _reminded, ...row } = promo.toJSON() as TradePromo;
  const spent = promo.form === 'goods' ? used.quantity : used.amount;
  return {
    ...row,
    benefit: describeBenefit(promo),
    period: promo.status === 'active' ? periodOf(promo) : null,
    change_request: pendingChange(promo),
    version: versionOf(promo),
    used: { orders: used.orders, spent, rest: promo.budget === null ? null : Math.max(0, promo.budget - spent) },
  };
};

export const getTradePromosService = async (requester: JwtPayload, { stage, company_id, search }: TradePromoListQuery, page: number, limit: number) => {
  const parsed = parsePromoStage(stage);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (search?.trim()) conditions.push(searchPromos(search.trim()));
    const { rows, count } = await findAllTradePromos({ [Op.and]: conditions }, parsed, wibDate(new Date()), page, limit, t);
    const usedOf = await sumUsed(rows.map(({ id }) => id), t);
    return { rows: rows.map((promo) => toView(promo, usedOf(promo.id))), count };
  });
};

export const readPromoView = async (id: string, requester: JwtPayload, t: Transaction) => {
  const promo = await readOwnPromo(id, requester, t);
  const usages = await withClaims(promo, await findUsages({ trade_promo_id: promo.id }, t), t);
  return { ...toView(promo, (await sumUsed([promo.id], t))(promo.id)), usages };
};

/** Satu promo dengan semua SO yang memakainya dan mana yang bisa diklaim */
export const getTradePromoService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readPromoView(id, requester, t));

const readProducts = async ({ product_ids, free_product_id }: ParsedPromo, company_id: string, owner_id: string, t: Transaction) => {
  const ids = [...new Set([...product_ids, ...(free_product_id ? [free_product_id] : [])])];
  const own = (await findProductsByIds(ids, owner_id, t)).filter((product) => product.company_id === company_id);
  const products = new Map(own.map(({ id, name, unit }): [string, PromoProduct] => [id, { id, name, unit }]));
  if (product_ids.some((id) => !products.has(id))) throw invalid('product_ids', 'Ada barang yang tidak ada di cabang ini');
  if (free_product_id && !products.has(free_product_id)) throw invalid('free_product_id', 'Barang gratisnya tidak ada di cabang ini');
  return { products: product_ids.map((id) => products.get(id)!), free_product: free_product_id ? products.get(free_product_id)! : null };
};

const readSupplier = async (supplier_id: string | null, company_id: string, t: Transaction) => {
  if (!supplier_id) return { supplier_id: null, supplier_name: null, supplier_contact: null, supplier_phone: null };
  const supplier = await findSupplierById(supplier_id, t);
  if (!supplier || supplier.header_id !== company_id) throw invalid('supplier_id', 'Supplier ini tidak ada di cabang ini');
  if (!supplier.active) throw invalid('supplier_id', 'Supplier ini nonaktif. Aktifkan dulu di Data Supplier');
  return { supplier_id, supplier_name: supplier.company_name, supplier_contact: supplier.contact_name, supplier_phone: supplier.phone };
};

/** Yang ditanggung sendiri tidak perlu supplier, tetapi mengurangi uang usaha: buatan karyawan menunggu izin Owner */
const nextStatus = ({ funded_by }: ParsedPromo, as_draft: boolean, requester: JwtPayload): TradePromoStatus => {
  if (as_draft) return 'draft';
  if (funded_by === 'supplier') return 'proposed';
  return requester.role === OWNER_ROLE ? 'active' : 'waiting_owner';
};

const buildFields = async (parsed: ParsedPromo, input: TradePromoInput, target: { company_id: string; owner_id: string; history: TradePromo['history'] }, requester: JwtPayload, t: Transaction) => {
  const { product_ids: _ids, free_product_id: _free, ...terms } = parsed;
  const goods = await readProducts(parsed, target.company_id, target.owner_id, t);
  const status = nextStatus(parsed, input.as_draft === true, requester);
  const by = await signerName(requester, t);
  return {
    ...terms,
    ...goods,
    ...(await readSupplier(parsed.supplier_id, target.company_id, t)),
    status,
    history: status === 'draft' ? target.history : withProposal(target.history, by, describeBenefit({ ...terms, ...goods })),
    approved_at: status === 'active' ? new Date() : null,
    approved_by: status === 'active' ? by : null,
    updated_by: requester.email,
  } satisfies Partial<TradePromoAttributes>;
};

/** Yang harus tahu sesudah promonya disimpan: supplier lewat WhatsApp, atau Owner lewat tombol lonceng */
const announce = async (id: string, status: TradePromoStatus): Promise<void> => {
  if (status === 'proposed') await sendPromoDocument(id);
};

const askOwner = async (promo: Pick<TradePromo, 'id' | 'name' | 'company_id' | 'owner_id'>, status: TradePromoStatus, by: string, t: Transaction): Promise<void> => {
  if (status !== 'waiting_owner') return;
  await notifyTradePromo(promo, { type: 'TRADE_PROMO_WAITING', title: 'Promo menunggu izinmu', message: `${by} membuat ${promo.name} yang ditanggung usaha sendiri. Izinkan dulu supaya bisa dipakai.` }, t);
};

export const createTradePromoService = async (input: TradePromoInput = {}, requester: JwtPayload) => {
  const parsed = parseTradePromo(input);
  const id = randomUUID();
  const status = await sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
    const fields = await buildFields(parsed, input, { company_id, owner_id, history: [] }, requester, t);
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const promo_no = await generateSerialNumber('TRADE_PROMO', owner_id, 'PRM', new Date().getFullYear(), company_code, t);
    await createTradePromo({ id, promo_no, company_id, owner_id, created_by: requester.email, ...fields }, t);
    await askOwner({ id, name: parsed.name, company_id, owner_id }, fields.status, await signerName(requester, t), t);
    return fields.status;
  });
  await announce(id, status);
  return getTradePromoService(id, requester);
};

const LOCKED: Partial<Record<TradePromoStatus, string>> = {
  active: 'Promo ini sudah resmi, jadi isinya terkunci. Hentikan lalu buat yang baru kalau ada yang berubah',
  stopped: 'Promo ini sudah dihentikan',
  cancelled: 'Promo ini sudah dibatalkan',
};

const assertOpen = ({ status }: TradePromo): void => {
  const message = LOCKED[status];
  if (message) throw new ConflictError(message);
};

/** Selama belum resmi isinya masih bisa diganti; supplier menyetujui yang terakhir */
export const reviseTradePromoService = async (id: string, input: TradePromoInput = {}, requester: JwtPayload) => {
  const parsed = parseTradePromo(input);
  const status = await sequelize.transaction(async (t) => {
    const promo = await lockOwnPromo(id, requester, t);
    assertOpen(promo);
    const fields = await buildFields(parsed, input, promo, requester, t);
    await updateTradePromo(id, fields, t);
    await askOwner({ id, name: parsed.name, company_id: promo.company_id, owner_id: promo.owner_id }, fields.status, await signerName(requester, t), t);
    return fields.status;
  });
  await announce(id, status);
  return getTradePromoService(id, requester);
};

export const allowTradePromoService = (id: string, requester: JwtPayload) => {
  assertOwner(requester, 'mengizinkan promo yang ditanggung sendiri');
  return sequelize.transaction(async (t) => {
    const promo = await lockOwnPromo(id, requester, t);
    if (promo.status !== 'waiting_owner') throw new ConflictError('Promo ini tidak sedang menunggu izin Owner');
    await updateTradePromo(id, { status: 'active', approved_at: new Date(), approved_by: await signerName(requester, t), updated_by: requester.email }, t);
    return readPromoView(id, requester, t);
  });
};

/** Yang belum resmi batal; yang sudah resmi berhenti dipakai mulai sekarang, dan SO yang sudah memakainya tetap bisa diklaim */
export const stopTradePromoService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const stop_reason = parseReason(input?.reason);
  const wasActive = await sequelize.transaction(async (t) => {
    const promo = await lockOwnPromo(id, requester, t);
    const isActive = promo.status === 'active';
    if (!isActive) assertOpen(promo);
    await updateTradePromo(id, { status: isActive ? 'stopped' : 'cancelled', stopped_at: new Date(), stopped_by: await signerName(requester, t), stop_reason, updated_by: requester.email }, t);
    return isActive && promo.funded_by === 'supplier';
  });
  if (wasActive) await sendPromoDocument(id);
  return getTradePromoService(id, requester);
};

export const resendTradePromoService = async (id: string, requester: JwtPayload) => {
  const promo = await sequelize.transaction((t) => readOwnPromo(id, requester, t));
  if (promo.funded_by !== 'supplier') throw new ConflictError('Promo ini ditanggung sendiri, jadi tidak ada supplier yang perlu dikirimi');
  if (promo.status === 'draft' || promo.status === 'cancelled') throw new ConflictError('Promo ini belum diterbitkan atau sudah batal');
  await resendPromoDocument(id);
  return getTradePromoService(id, requester);
};

export const getTradePromoFileService = async (id: string, requester: JwtPayload, kind: 'letter' | 'report') => {
  const promo = await sequelize.transaction((t) => readOwnPromo(id, requester, t));
  return buildPromoDocument(promo, kind);
};
