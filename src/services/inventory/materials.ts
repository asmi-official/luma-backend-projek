import { roundMoney, roundQuantity } from '../../utils/quantity';
import type { MaterialBatch } from './repository';

/** Yang diambil dari satu stok masuk, dalam satuannya sendiri */
export type MaterialTake = { inventory_id: string; name: string; unit: string; quantity: number; unit_cost: number | null };

export interface MaterialPlan {
  name: string;
  unit: string;
  needed: number;
  stock: number;
  /** 0 = cukup */
  short: number;
  /** Biaya untuk semua `needed`; yang kurang dihitung dari harga belanja terakhir. null = harganya belum diisi */
  cost: number | null;
  uses: MaterialTake[];
}

/** `max` = paling banyak yang bisa dibuat, 0 kalau belum ada bahannya */
export type ProductPlan = { max: number; materials: MaterialPlan[]; cost: number | null };

// jumlah produk yang tersisa karena pembulatan 6 desimal, bukan karena bahannya kurang
const EPSILON = 1e-6;

/** Nama yang sama tanpa membedakan huruf besar adalah bahan yang sama */
const groupByMaterial = (batches: MaterialBatch[]): MaterialBatch[][] => {
  const groups = new Map<string, MaterialBatch[]>();
  for (const batch of batches) {
    const key = batch.name.toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), batch]);
  }
  return [...groups.values()];
};

/** Cukup untuk berapa produk, dari semua stok masuk satu bahan */
const countPerMaterial = (group: MaterialBatch[]): number =>
  Math.floor(group.reduce((sum, { remaining, per_product }) => sum + remaining / per_product, 0) + EPSILON);

/** Jumlah produk yang bisa dibuat dari semua bahannya, dibatasi bahan yang paling sedikit */
export const countMakeable = (batches: MaterialBatch[]): number => {
  const groups = groupByMaterial(batches);
  return groups.length === 0 ? 0 : Math.min(...groups.map(countPerMaterial));
};

/** Bahan yang sisanya tidak cukup untuk satu produk pun */
export const findMissingMaterials = (batches: MaterialBatch[]): string[] =>
  groupByMaterial(batches).filter((group) => countPerMaterial(group) === 0).map((group) => group[group.length - 1]!.name);

/** null kalau salah satunya belum ada, karena jumlah sebagian terbaca seperti modal yang terlalu murah */
const sumCosts = (costs: (number | null)[]): number | null =>
  costs.reduce((sum, cost) => (sum === null || cost === null ? null : sum + cost), 0 as number | null);

/** Satu bahan: dari yang terlama dibeli, masing-masing dengan takarannya sendiri. Ditampilkan dalam satuan yang terbaru */
const planMaterial = (batches: MaterialBatch[], quantity: number): MaterialPlan => {
  const { name, unit, conversion, per_product, unit_cost } = batches[batches.length - 1]!;
  const uses: MaterialTake[] = [];
  let rest = quantity;
  let needed = 0;
  for (const batch of batches) {
    const makeable = Math.min(rest, batch.remaining / batch.per_product);
    const taken = Math.min(batch.remaining, roundQuantity(makeable * batch.per_product));
    if (taken > 0) uses.push({ inventory_id: batch.id, name, unit: batch.unit, quantity: taken, unit_cost: batch.unit_cost });
    needed += (taken * batch.conversion) / conversion;
    rest -= makeable;
    if (rest < EPSILON) rest = 0;
  }
  const short = roundQuantity(rest * per_product);
  return {
    name,
    unit,
    needed: roundQuantity(needed + short),
    stock: roundQuantity(batches.reduce((sum, { remaining, conversion: size }) => sum + (remaining * size) / conversion, 0)),
    short,
    cost: sumCosts([...uses, ...(short > 0 ? [{ quantity: short, unit_cost }] : [])].map(({ quantity: amount, unit_cost: price }) => (price === null ? null : amount * price))),
    uses,
  };
};

/** Bahan untuk membuat sejumlah produk, dari stok masuk yang terhubung ke produk itu (terlama dulu) */
export const planMaterials = (batches: MaterialBatch[], quantity: number): ProductPlan => {
  const materials = groupByMaterial(batches)
    .map((group) => planMaterial(group, quantity))
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  return { max: countMakeable(batches), materials, cost: sumCosts(materials.map(({ cost }) => cost)) };
};

/** Biaya tiap bahan per 1 produk kalau memakai belanja terakhirnya */
const latestCosts = (batches: MaterialBatch[]): { name: string; cost: number | null }[] =>
  groupByMaterial(batches).map((group) => {
    const { name, per_product, unit_cost } = group[group.length - 1]!;
    return { name, cost: unit_cost === null ? null : per_product * unit_cost };
  });

/** Biaya bahan per 1 produk kalau semuanya memakai belanja terakhir */
export const latestCost = (batches: MaterialBatch[]): number | null => {
  const cost = sumCosts(latestCosts(batches).map(({ cost: material_cost }) => material_cost));
  return cost === null ? null : roundMoney(cost);
};

/** Bahan yang belanja terakhirnya lebih mahal daripada yang sedang dipakai */
export const risingMaterials = (batches: MaterialBatch[]): string[] => {
  const latest = new Map(latestCosts(batches).map(({ name, cost }) => [name, cost]));
  return planMaterials(batches, 1).materials.flatMap(({ name, cost }) => (cost !== null && roundMoney(latest.get(name) ?? 0) > roundMoney(cost) ? [name] : []));
};

/** Bahan yang belum punya harga untuk produk berikutnya */
export const unpricedMaterials = (batches: MaterialBatch[]): string[] =>
  planMaterials(batches, 1).materials.filter(({ cost }) => cost === null).map(({ name }) => name);

/** Beberapa produk sekaligus. Bahan yang dipakai bersama dibagi berurutan, jadi sisanya tidak terhitung dua kali */
export const planProducts = (batches: MaterialBatch[], quantities: Map<string, number>): Map<string, ProductPlan> => {
  const left = new Map(batches.map(({ id, remaining }) => [id, remaining]));
  return new Map(
    [...quantities].map(([product_id, quantity]) => {
      const own = batches.filter((batch) => batch.product_id === product_id).map((batch) => ({ ...batch, remaining: left.get(batch.id)! }));
      const plan = planMaterials(own, quantity);
      for (const use of plan.materials.flatMap(({ uses }) => uses)) left.set(use.inventory_id, roundQuantity(left.get(use.inventory_id)! - use.quantity));
      return [product_id, plan];
    })
  );
};
