import { Op, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import { branchScope, resolveBranch, resolveOwnerId } from '../access/service';
import { findKnownMaterials } from '../inventory/repository';
import { issuePurchaseOrder } from './create';
import { readOwnPurchaseOrder } from './lock';
import { noteFileName, renderPurchaseOrder } from './note';
import { findAllPurchaseOrders, searchOrders } from './repository';
import type { CreatePurchaseOrderInput, MaterialQuery, PurchaseOrderListQuery } from './types';
import { parseListFilter } from './validation';
import { toView } from './view';
import { resendPurchaseOrder, sendPurchaseOrder } from './whatsapp';

export const getPurchaseOrderService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => toView(await readOwnPurchaseOrder(id, requester, t)));

export const getPurchaseOrdersService = async (requester: JwtPayload, { company_id, search, ...query }: PurchaseOrderListQuery, page: number, limit: number) => {
  const { stage, status } = parseListFilter(query);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (status) conditions.push({ status });
    if (search?.trim()) conditions.push(searchOrders(search.trim()));
    const { rows, count } = await findAllPurchaseOrders({ [Op.and]: conditions }, stage, page, limit, t);
    return { rows: rows.map(toView), count };
  });
};

/** Terbit dan terkunci, lalu PDF-nya dikirim ke WhatsApp supplier. Kalau gagal terkirim, PO tetap terbit */
export const createPurchaseOrderService = async (input: CreatePurchaseOrderInput | undefined, requester: JwtPayload) => {
  const id = await issuePurchaseOrder(input, requester);
  await sendPurchaseOrder(id);
  return getPurchaseOrderService(id, requester);
};

const MATERIAL_LIMIT = 50;

/** Bahan yang pernah dibeli cabang ini, untuk dipilih di form PO */
export const getMaterialsService = (requester: JwtPayload, { company_id, search }: MaterialQuery) =>
  sequelize.transaction(async (t) => {
    const branch = await resolveBranch(requester, await resolveOwnerId(requester, t), assertUuid(company_id, 'company_id', 'Cabang'), t);
    const materials = await findKnownMaterials(branch.id, { search: search?.trim(), limit: MATERIAL_LIMIT }, t);
    return materials.map(({ products: _products, ...material }) => material);
  });

export const getPurchaseOrderNoteService = async (id: string, requester: JwtPayload) => {
  const order = await sequelize.transaction((t) => readOwnPurchaseOrder(id, requester, t));
  return { name: noteFileName(order), content: await renderPurchaseOrder(order) };
};

export const resendPurchaseOrderService = async (id: string, requester: JwtPayload) => {
  const { status } = await getPurchaseOrderService(id, requester);
  if (status === 'cancelled') throw new ConflictError('PO ini sudah dibatalkan');
  await resendPurchaseOrder(id);
  return getPurchaseOrderService(id, requester);
};
