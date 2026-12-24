import { randomUUID } from 'node:crypto';
import { wibDate } from '../../utils/time';
import FlexParam, { UNIT_TYPE_PARAM } from '../flex-params/model';
import Inventory from '../inventory/model';
import InventoryItem from '../inventory-items/model';
import Product from '../products/model';
import Promo from '../promos/model';
import { createBranches } from './branches';
import { BRANCHES, CATEGORIES, INVENTORIES, PRODUCTS, PROMO, ROLES } from './sample-data';
import type { SeedContext, SeededBranch, SeededBusiness } from './types';

/** Usaha karangan, untuk Owner yang usahanya belum punya produk */

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const createCatalog = async ({ t, now, own }: SeedContext, company_id: string, branchNo: number): Promise<SeededBranch> => {
  const categories = await FlexParam.bulkCreate(
    CATEGORIES.map((category) => ({ ...category, ...own, company_id, type_param: 'CATEGORY_OWNER', level: 1, active: true })),
    { transaction: t }
  );
  const promo = await Promo.create(
    { ...PROMO, ...own, company_id, status: 'Aktif', start_date: wibDate(new Date(now)), end_date: wibDate(new Date(now + YEAR_MS)) },
    { transaction: t }
  );
  const products = await Product.bulkCreate(
    PRODUCTS.map(({ is_promo, ...product }, index) => ({
      ...product,
      ...own,
      company_id,
      sku: `CONTOH-${branchNo}-${String(index + 1).padStart(3, '0')}`,
      category_id: categories.find((category) => category.value_param === product.category)!.id,
      promo_id: is_promo ? promo.id : null,
      active: true,
    })),
    { transaction: t }
  );
  return { id: company_id, tax_rate: 0, products, promos: [promo] };
};

const createInventories = async ({ t, own }: SeedContext, branches: SeededBranch[]): Promise<void> => {
  const units = await FlexParam.findAll({ where: { type_param: UNIT_TYPE_PARAM }, transaction: t });
  const unitId = (name: string) => units.find((unit) => unit.value_param === name)?.id;

  const rows = branches.flatMap((branch) =>
    INVENTORIES.flatMap(({ unit, used_by, ...inventory }) => {
      const [unit_id, used_unit_id] = [unitId(unit), unitId(used_by.unit)];
      const product = branch.products.find(({ name }) => name === used_by.product);
      if (!unit_id || !used_unit_id || !product) return [];
      const id = randomUUID();
      return [{
        inventory: { ...inventory, ...own, id, unit_id, company_id: branch.id },
        item: { ...own, inventory_id: id, product_id: product.id, quantity: used_by.quantity, unit_id: used_unit_id },
      }];
    })
  );
  await Inventory.bulkCreate(rows.map((row) => row.inventory), { transaction: t });
  await InventoryItem.bulkCreate(rows.map((row) => row.item), { transaction: t });
};

export const createSampleBusiness = async (context: SeedContext): Promise<SeededBusiness> => {
  const branchIds = await createBranches(context, BRANCHES);
  const branches: SeededBranch[] = [];
  for (const [index, id] of branchIds.entries()) branches.push(await createCatalog(context, id, index + 1));
  await createInventories(context, branches);

  return {
    branches,
    employees: ROLES.map((role, index) => {
      const branch_id = branchIds[index % branchIds.length]!;
      return { role, active: true, branch_id, access_branch_ids: [branch_id] };
    }),
    payment_param_ids: null,
  };
};
