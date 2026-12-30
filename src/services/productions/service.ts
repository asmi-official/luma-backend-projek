import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid, formatQuantity, roundMoney, roundQuantity } from '../../utils/quantity';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { signerName } from '../delivery-orders/lock';
import { planMaterials, type ProductPlan } from '../inventory/materials';
import { findProductBatches } from '../inventory/repository';
import { lockMaterials, recordMaterialUses, returnMaterials, sumUseCosts } from '../material-uses/service';
import { generateSerialNumbers } from '../naming-series/service';
import type Product from '../products/model';
import { adjustProductStocks } from '../products/repository';
import { getProductByIdService } from '../products/service';
import { parseReason } from '../sales-orders/validation';
import { OWNER_ROLE } from '../users/model';
import { applyProductionCost } from './cost';
import type Production from './model';
import { createProduction, findAllProductions, findProduction, lockProduction, searchProductions, updateProduction } from './repository';
import type { CreateProductionInput, FinishProductionInput, MaterialPlanQuery, ProductionListQuery } from './types';
import { parseCount, parseProduction, parseProductionStatus, parseResult } from './validation';

const NOT_FOUND = 'Produksi tidak ditemukan';

/** Bahan yang diambil dari beberapa stok masuk dijumlahkan, karena yang membacanya hanya perlu total per bahan */
const sumMaterials = (materials: Production['materials']) => {
  const totals = new Map<string, { name: string; unit: string; quantity: number; cost: number | null }>();
  for (const { name, unit, quantity, unit_cost } of materials) {
    const key = `${name.toLowerCase()} ${unit}`;
    const { quantity: before, cost } = totals.get(key) ?? { quantity: 0, cost: 0 };
    totals.set(key, { name, unit, quantity: roundQuantity(before + quantity), cost: cost === null || unit_cost === null ? null : roundMoney(cost + quantity * unit_cost) });
  }
  return [...totals.values()];
};

const toView = (production: Production) => {
  const { owner_id: _owner, created_by: _created, updated_by: _updated, product, ...rest } = production.toJSON() as unknown as Production;
  return { ...rest, product_stock: product.stock, material_cost: sumUseCosts(production.materials), materials: sumMaterials(production.materials) };
};

const readOwnProduction = async (id: string, requester: JwtPayload, t: Transaction): Promise<Production> => {
  const owner_id = await resolveOwnerId(requester, t);
  const production = await findProduction({ id: assertUuid(id, 'id', 'Produksi'), owner_id }, t);
  if (!production) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, production.company_id, t, NOT_FOUND);
  return production;
};

export const getProductionService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => toView(await readOwnProduction(id, requester, t)));

export const getProductionsService = async (requester: JwtPayload, { status, company_id, search }: ProductionListQuery, page: number, limit: number) => {
  const state = parseProductionStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchProductions(search.trim()));
    const { rows, count } = await findAllProductions({ [Op.and]: conditions }, page, limit, t);
    return { rows: rows.map(toView), count };
  });
};

const readProducible = async (id: string, requester: JwtPayload, t: Transaction): Promise<Product> => {
  const product = await getProductByIdService(id, requester, t);
  if (product.made_to_order) throw new ConflictError(`${product.name} dibuat saat dipesan, jadi tidak perlu diproduksi dulu`);
  return product;
};

/** Hitungan bahan sebelum produksi dimulai, untuk ditampilkan di form */
export const getMaterialPlanService = async (requester: JwtPayload, query: MaterialPlanQuery) => {
  const quantity = parseCount(query.quantity, 'quantity', { min: 1 });
  return sequelize.transaction(async (t) => {
    const product = await readProducible(assertUuid(query.product_id, 'product_id', 'Produk'), requester, t);
    const { max, materials } = planMaterials(await findProductBatches([product.id], t), quantity);
    return { max, materials: materials.map(({ uses: _uses, cost: _cost, ...material }) => material) };
  });
};

const assertEnough = ({ max, materials }: ProductPlan, { name, unit }: Product): void => {
  if (materials.length === 0) throw new ConflictError(`${name} belum punya bahan. Sambungkan bahannya di Inventory dulu`);
  const short = materials.filter((material) => material.short > 0);
  if (short.length === 0) return;
  const names = short.map((material) => `${material.name} kurang ${formatQuantity(material.short)} ${material.unit}`).join(', ');
  throw new ConflictError(`Bahan belum cukup: ${names}. Paling banyak bisa dibuat ${max.toLocaleString('id-ID')} ${unit}`);
};

/** Bahannya langsung terpotong. Yang sudah dimulai tidak bisa diubah; yang salah dibatalkan dan tetap tersimpan */
export const startProductionService = async (input: CreateProductionInput | undefined, requester: JwtPayload) => {
  const { product_id, quantity, worker_name } = parseProduction(input);
  const id = randomUUID();
  return sequelize.transaction(async (t) => {
    const product = await readProducible(product_id, requester, t);
    const plan = (await lockMaterials(new Map([[product_id, quantity]]), t)).get(product_id)!;
    assertEnough(plan, product);
    const { owner_id } = product;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [production_no] = await generateSerialNumbers({ type_naming_series: 'PRODUCTION', owner_id, prefix: 'PRD', year: new Date().getFullYear(), company_code }, 1, t);
    await createProduction(
      {
        id,
        production_no: production_no!,
        product_id,
        product_name: product.name,
        unit: product.unit,
        quantity,
        worker_name,
        started_by: await signerName(requester, t),
        company_id: product.company_id!,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    await recordMaterialUses([plan], { production_id: id }, { owner_id, email: requester.email }, t);
    return toView(await readOwnProduction(id, requester, t));
  });
};

const lockRunning = async (id: string, requester: JwtPayload, t: Transaction): Promise<Production> => {
  const production = await readOwnProduction(id, requester, t);
  const { status } = (await lockProduction(id, t))!;
  if (status !== 'running') throw new ConflictError(status === 'done' ? 'Produksi ini sudah selesai' : 'Produksi ini sudah dibatalkan');
  return production;
};

/** Hanya hasil yang jadi yang masuk stok produk; bahan untuk yang gagal tetap terpakai */
export const finishProductionService = (id: string, input: FinishProductionInput | undefined, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    const production = await lockRunning(id, requester, t);
    const { product_id, quantity } = production;
    const result = parseResult(input, quantity);
    const cost = await applyProductionCost(production, result.result_quantity, t);
    await adjustProductStocks(new Map([[product_id, result.result_quantity]]), requester.email, t);
    const finished = { finished_at: new Date(), finished_by: await signerName(requester, t) };
    await updateProduction(id, { status: 'done', ...result, ...cost, ...finished, updated_by: requester.email }, t);
    return toView(await readOwnProduction(id, requester, t));
  });

export const cancelProductionService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  return sequelize.transaction(async (t) => {
    await lockRunning(id, requester, t);
    await returnMaterials({ production_id: id }, requester.email, t);
    const cancelled = { cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason };
    await updateProduction(id, { status: 'cancelled', ...cancelled, updated_by: requester.email }, t);
    return toView(await readOwnProduction(id, requester, t));
  });
};
