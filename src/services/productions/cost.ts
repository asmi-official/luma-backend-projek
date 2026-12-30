import type { Transaction } from 'sequelize';
import { readUsedCost } from '../material-uses/service';
import { toUnitCost } from '../products/costing';
import { updateProductCosts } from '../products/costing-repository';
import { lockProductStocks } from '../products/repository';
import { roundMoney } from '../../utils/quantity';
import type Production from './model';

/** Rata-rata stok yang masih ada dan hasil produksi yang baru masuk */
const averageCost = (stock: number, cost: number, result: number, unit_cost: number): number => {
  const rest = Math.max(0, stock);
  return roundMoney((rest * cost + result * unit_cost) / (rest + result));
};

/**
 * Biaya semua bahannya ditanggung hasil yang jadi, lalu dirata-rata dengan stok lama di harga modal produknya. Dipanggil
 * sebelum hasilnya masuk stok. Modal yang diketik sendiri tidak berubah.
 */
export const applyProductionCost = async ({ id, product_id }: Production, result_quantity: number, t: Transaction) => {
  const [product] = await lockProductStocks([product_id], t);
  const material_cost = await readUsedCost(id, t);
  const { stock, cost_price, extra_cost, auto_cost } = product!;
  const unit_cost = toUnitCost(material_cost, result_quantity, auto_cost ? extra_cost : 0);
  if (!auto_cost || unit_cost === null) return { unit_cost };
  const cost_before = Number(cost_price);
  await updateProductCosts(new Map([[product_id, averageCost(stock, cost_before, result_quantity, unit_cost)]]), t);
  return { unit_cost, stock_before: stock, cost_before };
};
