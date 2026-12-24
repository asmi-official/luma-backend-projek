import type { Transaction } from 'sequelize';
import type FlexParam from './model';
import { bulkCreateFlexParams, bulkUpdateCopiedFlexParams, findBranchCategories } from './repository';
import type { CopyCategoriesInput } from './types';
import { parseIds, resolveCopyBranches, summarizeCopies, type CopyActor } from '../access/copy-branches';
import type Company from '../company/model';
import { runCopyJob, startCopyJob } from '../copy-jobs/service';
import type { CopyWork, StartedCopy } from '../copy-jobs/types';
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
 * Kategori cabang tujuan untuk produk yang disalin: dikenali dari kategori asalnya lalu dari namanya, null bila belum
 * ada. Tidak pernah membuat kategori, supaya isi cabang tujuan hanya yang sengaja disalin atau dibuat pemiliknya.
 */
export const matchBranchCategories = async (source_company_id: string, branches: Company[], t: Transaction) => {
  const categories = await findBranchCategories([source_company_id, ...branches.map((branch) => branch.id)], t);
  const sources = categories.filter((row) => row.company_id === source_company_id);
  const keyOf = (category_id: string, branch: Company) => `${branch.id}:${category_id}`;

  const matched = new Map(
    planCopies(sources, branches, categories, identify, false).map(({ source, branch, target }) => [keyOf(source.id, branch), target])
  );
  const byName = new Map(categories.map((row) => [nameKey(row.company_id, row.value_param), row]));
  const sourceById = new Map(sources.map((row) => [row.id, row]));

  return (category_id: string | null, branch: Company): FlexParam | null => {
    const source = sourceById.get(category_id ?? '');
    if (!source) return null;
    // nama yang dipakai kategori dari asal lain tetap berarti kategori yang sama bagi produknya
    return matched.get(keyOf(source.id, branch)) ?? byName.get(nameKey(branch.id, source.value_param)) ?? null;
  };
};

/** Memeriksa isian dan menentukan apa yang dibuat atau diperbarui di tiap cabang, tanpa mengubah apa pun */
const planCategoryCopies = async (input: CopyCategoriesInput, requester: CopyActor, t: Transaction) => {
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
  return { owner_id, source, branches, copies, results: summarizeCopies(branches, copies, sources.length) };
};

/**
 * Menyalin kategori produk satu cabang ke cabang lain. Yang sudah ada di cabang tujuan dilewati, atau disamakan nama,
 * deskripsi, dan ikonnya bila update_existing. Status aktifnya tidak ikut diubah.
 */
const copyCategories = (input: CopyCategoriesInput, requester: CopyActor): CopyWork => async (t, track) => {
  const { owner_id, copies, results } = await planCategoryCopies(input, requester, t);
  const onProgress = track(copies.length);

  const updated = copies.flatMap((copy) => (copy.target ? [{ ...copy.target.get(), updated_at: new Date(), ...sharedFields(copy, requester.email) }] : []));
  await bulkUpdateCopiedFlexParams(updated, t);
  onProgress(updated.length);
  await createCategories(copies.filter((copy) => !copy.target), owner_id, requester, t);
  onProgress(copies.length - updated.length);
  await syncProductCategoryNames(updated.map((row) => row.id), t);

  return { results };
};

/** Memeriksa isiannya selagi pengirimnya menunggu, lalu mencatat bahwa salinannya mulai berjalan */
export const startCategoryCopyService = async (input: CopyCategoriesInput, requester: CopyActor, t: Transaction): Promise<StartedCopy> => {
  const { owner_id, source, branches } = await planCategoryCopies(input, requester, t);
  const job = await startCopyJob('CATEGORY', source, { owner_id, user_id: requester.user_id }, branches.length, t);
  return { id: job.id, run: () => runCopyJob(job, copyCategories(input, requester)) };
};
