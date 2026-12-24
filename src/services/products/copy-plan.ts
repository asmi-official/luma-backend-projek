import type { Transaction } from 'sequelize';
import type Product from './model';
import { findProductIdentities } from './repository';
import type Company from '../company/model';

/** Satu produk asal untuk satu cabang tujuan. `target` = produk cabang itu yang diperbarui, null = produk baru */
export type Copy = { id: string; name: string; product: Product; branch: Company; target: Product | null };

/** Nama produk dan kategori dianggap sama tanpa membedakan huruf besar/kecil, seperti saat dibuat manual */
export const nameKey = (company_id: string | null, name: string): string => `${company_id}:${name.trim().toLowerCase()}`;

/** Produk paling awal dari sebuah salinan, supaya menyalin salinannya lagi tetap dikenali sebagai produk yang sama */
export const originId = (product: Product): string => product.source_product_id ?? product.id;

const planBranch = (products: Product[], branch: Company, existing: Product[]): Copy[] => {
  const byOrigin = new Map(existing.map((product) => [originId(product), product]));
  const byName = new Map(existing.map((product) => [nameKey(branch.id, product.name), product]));
  const holder = new Map(existing.map((product) => [nameKey(branch.id, product.name), product.id]));

  const update = (product: Product, target: Product): Copy => {
    const key = nameKey(branch.id, product.name);
    // nama barunya sedang dipakai produk lain di cabang itu, jadi nama lamanya dipertahankan
    if ((holder.get(key) ?? target.id) !== target.id) return { id: target.id, name: target.name, product, branch, target };
    holder.delete(nameKey(branch.id, target.name));
    holder.set(key, target.id);
    return { id: target.id, name: product.name, product, branch, target };
  };

  // yang asalnya sama lebih dulu, karena penggantian namanya bisa membebaskan nama untuk produk baru
  const known = products.flatMap((product) => {
    const target = byOrigin.get(originId(product));
    return target ? [update(product, target)] : [];
  });
  const matched = new Set(known.map((copy) => copy.id));

  const rest = products.flatMap((product): Copy[] => {
    if (byOrigin.has(originId(product))) return [];
    const key = nameKey(branch.id, product.name);
    const target = byName.get(key);
    // produk buatan sendiri yang namanya sama dianggap produk yang sama, lalu dihubungkan
    if (target && !target.source_product_id && !matched.has(target.id)) return [update(product, target)];
    if (holder.has(key)) return [];
    const id: string = crypto.randomUUID();
    holder.set(key, id);
    return [{ id, name: product.name, product, branch, target: null }];
  });
  return [...known, ...rest];
};

/** Menentukan produk mana yang dibuat dan mana yang diperbarui di tiap cabang tujuan */
export const planCopies = async (products: Product[], branches: Company[], t: Transaction): Promise<Copy[]> => {
  const existing = await findProductIdentities(branches.map((branch) => branch.id), t);
  return branches.flatMap((branch) => planBranch(products, branch, existing.filter((product) => product.company_id === branch.id)));
};
