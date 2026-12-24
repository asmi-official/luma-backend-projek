import type { Transaction } from 'sequelize';
import type FlexParam from './model';
import { bulkCreateFlexParams, bulkUpdateCopiedFlexParams, findBranchCategories } from './repository';
import type { CopyCategoriesInput } from './types';
import { parseIds, resolveCopyBranches, summarizeCopies, type CopyActor } from '../access/copy-branches';
import type Company from '../company/model';
import { syncProductCategoryNames } from '../products/repository';
import { invalid, NotFoundError } from '../../utils/app-error';
import { nameKey, planCopies, sourceIdOf, type Copy, type Identity } from '../../utils/copy-plan';

const MAX_COPIES = 1000;

type CategoryCopy = Copy<FlexParam, Company>;

const identify: Identity<FlexParam> = (row) => ({ name: row.value_param, source_id: row.source_param_id });

const sharedFields = (copy: CategoryCopy, email: string) => {
  const { description, icon, color_icon, color_bg_icon } = copy.source;
  return {
    id: copy.id, value_param: copy.name, description, icon, color_icon, color_bg_icon,
    source_param_id: sourceIdOf(copy, identify), updated_by: email,
  };
};

const createCategories = (copies: CategoryCopy[], owner_id: string, requester: CopyActor, t: Transaction) =>
  bulkCreateFlexParams(
    copies.map((copy) => ({
      ...sharedFields(copy, requester.email), type_param: copy.source.type_param, level: 1, active: copy.source.active,
      owner_id, company_id: copy.branch.id, user_id: requester.user_id, created_by: requester.email,
    })),
    t
  );

/**
 * Kategori untuk produk yang disalin: dikenali dari kategori asalnya lalu dari namanya, dan dibuat bila belum ada.
 * Kategori yang sudah ada tidak diubah.
 */
export const matchBranchCategories = async (
  needs: { category_id: string | null; branch: Company }[],
  source_company_id: string,
  owner_id: string,
  requester: CopyActor,
  t: Transaction
) => {
  const branches = [...new Map(needs.map(({ branch }) => [branch.id, branch])).values()];
  const categories = await findBranchCategories([source_company_id, ...branches.map((branch) => branch.id)], t);
  const keyOf = (category_id: string | null, branch_id: string) => `${branch_id}:${category_id}`;
  const needed = new Set(needs.map(({ category_id, branch }) => keyOf(category_id, branch.id)));

  const sources = categories.filter((row) => row.company_id === source_company_id);
  const plan = planCopies(sources, branches, categories, identify, false)
    .filter(({ source, branch }) => needed.has(keyOf(source.id, branch.id)));
  await createCategories(plan.filter((copy) => !copy.target), owner_id, requester, t);

  const planned = new Map(plan.map((copy) => [keyOf(copy.source.id, copy.branch.id), { id: copy.id, name: copy.target?.value_param ?? copy.name }]));
  const byName = new Map(categories.map((row) => [nameKey(row.company_id, row.value_param), { id: row.id, name: row.value_param }]));
  const sourceById = new Map(sources.map((row) => [row.id, row]));

  return (category_id: string | null, branch: Company): { id: string; name: string } | null => {
    const source = sourceById.get(category_id ?? '');
    if (!source) return null;
    // tidak ada di rencana = namanya dipakai kategori dari asal lain, jadi kategori bernama sama itulah yang dipakai
    return planned.get(keyOf(source.id, branch.id)) ?? byName.get(nameKey(branch.id, source.value_param)) ?? null;
  };
};

/**
 * Menyalin kategori produk satu cabang ke cabang lain. Yang sudah ada di cabang tujuan dilewati, atau disamakan nama,
 * deskripsi, dan ikonnya bila update_existing. Status aktifnya tidak ikut diubah.
 */
export const copyCategoriesService = async (input: CopyCategoriesInput, requester: CopyActor, t: Transaction) => {
  const { owner_id, source, branches } = await resolveCopyBranches(input, requester, t);
  const ids = input.category_ids === undefined ? null : parseIds(input.category_ids, 'category_ids', 'Kategori');
  const categories = await findBranchCategories([source.id, ...branches.map((branch) => branch.id)], t);
  const sources = categories.filter((row) => row.company_id === source.id && (!ids || ids.includes(row.id)));
  if (ids && sources.length !== ids.length) throw new NotFoundError('Kategori tidak ditemukan');
  if (sources.length === 0) throw invalid('category_ids', 'Cabang asal belum punya kategori');

  const updates = input.update_existing === true;
  const plan = planCopies(sources, branches, categories, identify, updates);
  const copies = updates ? plan : plan.filter((copy) => !copy.target);
  if (copies.length > MAX_COPIES) {
    throw invalid('category_ids', `Sekali salin maksimal ${MAX_COPIES.toLocaleString('id-ID')} kategori. Kurangi kategori atau cabangnya.`);
  }

  const updated = copies.flatMap((copy) => (copy.target ? [{ ...copy.target.get(), updated_at: new Date(), ...sharedFields(copy, requester.email) }] : []));
  await bulkUpdateCopiedFlexParams(updated, t);
  await createCategories(copies.filter((copy) => !copy.target), owner_id, requester, t);
  await syncProductCategoryNames(updated.map((row) => row.id), t);

  return summarizeCopies(branches, copies, sources.length);
};
