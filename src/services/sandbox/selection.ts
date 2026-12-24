import { LOW_STOCK_LIMIT } from '../products/model';

/** Batas isi salinan: cukup untuk mencoba tiap kasus, tanpa membuka seluruh usaha ke pemegang key */
export const MAX_BRANCHES = 3;
export const MAX_PRODUCTS = 20;
export const MAX_EMPLOYEES = 5;

export interface ProductCandidate {
  id: string;
  company_id?: string | null;
  category_id?: string | null;
  stock: number;
  active: boolean;
  has_promo: boolean;
  has_ingredient: boolean;
  sold: number;
}

/** Bergiliran dari tiap daftar: yang pertama semua, lalu yang kedua semua, dan seterusnya */
const takeTurns = <T>(lists: T[][]): T[] =>
  Array.from({ length: Math.max(0, ...lists.map((list) => list.length)) }, (_, turn) => lists.flatMap((list) => list.slice(turn, turn + 1))).flat();

const groupBy = <T>(rows: T[], key: (row: T) => string): T[][] => {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return [...groups.values()];
};

const isLowStock = ({ stock }: ProductCandidate) => stock <= LOW_STOCK_LIMIT;

/**
 * Memilih produk yang mewakili kasus usahanya: satu dari tiap kategori, lalu bergiliran dari yang sedang promo, yang
 * stoknya menipis, yang memakai bahan, dan yang paling laku.
 */
export const pickProducts = (products: ProductCandidate[]): string[] => {
  const cases = (product: ProductCandidate) => [product.has_promo, isLowStock(product), product.has_ingredient].filter(Boolean).length;
  const bestSelling = [...products].sort((a, b) => Number(b.active) - Number(a.active) || b.sold - a.sold);

  // Wakil kategori yang sekaligus promo atau berbahan lebih berguna. Digilir per cabang supaya tidak habis di satu cabang
  const mostCases = [...bestSelling].sort((a, b) => Number(b.active) - Number(a.active) || cases(b) - cases(a));
  const categoryPicks = groupBy(mostCases, (product) => `${product.company_id}:${product.category_id}`).map(([first]) => first!);
  const picks = [
    ...takeTurns(groupBy(categoryPicks, (product) => String(product.company_id))),
    ...takeTurns([
      bestSelling.filter((product) => product.has_promo),
      bestSelling.filter(isLowStock),
      bestSelling.filter((product) => product.has_ingredient),
      bestSelling,
    ]),
  ];
  return [...new Set(picks.map((product) => product.id))].slice(0, MAX_PRODUCTS);
};

/** Pusat selalu ikut, lalu cabang dengan produk terbanyak */
export const pickBranches = <T extends { id: string }>(companies: T[], products: { company_id?: string | null }[]): T[] => {
  const [pusat, ...others] = companies;
  if (!pusat) return [];
  const total = (id: string) => products.filter((product) => product.company_id === id).length;
  const largest = others.map((company) => ({ company, total: total(company.id) })).sort((a, b) => b.total - a.total);
  return [pusat, ...largest.map(({ company }) => company)].slice(0, MAX_BRANCHES);
};

/** Tiap role diwakili lebih dulu */
export const pickEmployees = <T extends { role: string }>(employees: T[]): T[] =>
  takeTurns(groupBy(employees, (employee) => employee.role)).slice(0, MAX_EMPLOYEES);
