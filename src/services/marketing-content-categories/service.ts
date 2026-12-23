import { Op, Transaction, fn, col, literal, where as sqlWhere } from 'sequelize';
import FlexParam from '../flex-params/model';
import { createFlexParam, findFlexParamById, updateFlexParam } from '../flex-params/repository';
import { CONTENT_CATEGORY_TYPE } from '../marketing-contents/model';
import { hasMenuAccess } from '../role-menu-permissions/service';
import { resolveOwnerId } from '../products/service';
import { assertBranchAccess, assertSameBranch, branchScope, resolveBranch } from '../access/service';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/app-error';
import type { CreateContentCategoryInput, Requester, UpdateContentCategoryInput } from './types';

/**
 * Kategori konten = flex_params CONTENT_CATEGORIES:
 *   - bawaan Luma: owner_id kosong, berlaku untuk semua bisnis, tidak bisa diubah bisnis
 *   - buatan bisnis: milik satu cabang (owner_id + company_id), juga tercipta otomatis saat kategori baru diketik di form konten
 * Membuat & mengubah kategori: Owner, atau role yang diberi menu "Kategori Konten".
 */
export const CONTENT_CATEGORY_MENU = 'Kategori Konten';

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const parseName = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim()) throw invalid('name', 'Nama kategori wajib diisi');
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length > 100) throw invalid('name', 'Maksimal 100 karakter');
  return name;
};

const parseDescription = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid('description', 'Harus berupa teks');
  const text = value.trim();
  if (text.length > 500) throw invalid('description', 'Maksimal 500 karakter');
  return text || null;
};

// pemilik kategori baru: satu cabang
type CategoryOwner = { owner_id: string; company_id: string | null };

// kategori bawaan + milik cabang itu dengan nama sama (tanpa beda huruf besar/kecil)
const findCategoryByName = async (name: string, company_id: string | null, t?: Transaction, excludeId?: string) =>
  FlexParam.findOne({
    where: {
      type_param: CONTENT_CATEGORY_TYPE,
      [Op.or]: [{ owner_id: null }, { company_id }],
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
      [Op.and]: [sqlWhere(fn('lower', col('value_param')), name.toLowerCase())],
    },
    transaction: t,
  });

const assertCanManage = async (requester: Requester, t: Transaction) => {
  if (!(await hasMenuAccess(requester, CONTENT_CATEGORY_MENU, t))) {
    throw new ForbiddenError(`Kamu tidak punya akses menu ${CONTENT_CATEGORY_MENU} untuk membuat atau mengubah kategori`);
  }
};

// kategori yang bisa diubah: milik bisnis ini sendiri, bukan bawaan
const getOwnedCategory = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const category = await findFlexParamById(id, t);
  if (!category || category.type_param !== CONTENT_CATEGORY_TYPE) throw new NotFoundError('Kategori tidak ditemukan');
  if (category.owner_id !== owner_id) {
    if (category.owner_id === null) throw new ForbiddenError('Kategori bawaan Luma tidak bisa diubah');
    throw new NotFoundError('Kategori tidak ditemukan');
  }
  await assertBranchAccess(requester, category.company_id, t, 'Kategori tidak ditemukan');
  return category;
};

const createCategory = async (name: string, description: string | null, owner: CategoryOwner, requester: Requester, t: Transaction) =>
  createFlexParam(
    {
      type_param: CONTENT_CATEGORY_TYPE,
      value_param: name,
      description,
      user_id: requester.user_id,
      ...owner,
      level: 1,
      active: true,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

export const getContentCategoriesService = async (requester: Requester, company_id: string | undefined, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const scope = await branchScope(requester, owner_id, company_id, t);
  const [rows, can_manage] = await Promise.all([
    FlexParam.findAll({
      where: { type_param: CONTENT_CATEGORY_TYPE, [Op.or]: [{ owner_id: null }, scope] },
      attributes: ['id', 'value_param', 'description', 'owner_id', 'company_id', 'active', 'created_at', 'updated_at'],
      // bawaan dulu, lalu buatan bisnis; masing-masing urut nama
      order: [
        [literal('owner_id IS NULL'), 'DESC'],
        [fn('lower', col('value_param')), 'ASC'],
      ],
      transaction: t,
    }),
    hasMenuAccess(requester, CONTENT_CATEGORY_MENU, t),
  ]);

  return {
    rows: rows.map((row) => ({ ...row.toJSON(), is_default: row.owner_id === null })),
    can_manage,
  };
};

export const createContentCategoryService = async (input: CreateContentCategoryInput, requester: Requester, t: Transaction) => {
  await assertCanManage(requester, t);
  const { owner_id } = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);

  const name = parseName(input.name);
  if (await findCategoryByName(name, company_id, t)) {
    throw new ConflictError('Kategori sudah ada', [{ field: 'name', message: `Kategori "${name}" sudah ada` }]);
  }
  return createCategory(name, parseDescription(input.description), { owner_id, company_id }, requester, t);
};

export const updateContentCategoryService = async (
  id: string,
  input: UpdateContentCategoryInput,
  requester: Requester,
  t: Transaction
) => {
  await assertCanManage(requester, t);
  const { company_id } = await getOwnedCategory(id, requester, t);
  assertSameBranch(company_id, input.company_id);

  const changes: Partial<FlexParam> = {};
  if (input.name !== undefined) {
    changes.value_param = parseName(input.name);
    if (await findCategoryByName(changes.value_param, company_id, t, id)) {
      throw new ConflictError('Kategori sudah ada', [{ field: 'name', message: `Kategori "${changes.value_param}" sudah ada` }]);
    }
  }
  if (input.description !== undefined) changes.description = parseDescription(input.description);
  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') throw invalid('active', 'active harus true atau false');
    changes.active = input.active;
  }

  await updateFlexParam(id, { ...changes, updated_by: requester.email }, t);
  return findFlexParamById(id, t);
};

// soft delete: konten lama tetap menampilkan kategorinya
export const deleteContentCategoryService = async (id: string, requester: Requester, t: Transaction) => {
  await assertCanManage(requester, t);
  await getOwnedCategory(id, requester, t);

  await updateFlexParam(id, { deleted_by: requester.email }, t);
  await FlexParam.destroy({ where: { id }, transaction: t });
};

/**
 * Kategori untuk konten baru: dipilih dari daftar (category_id) atau diketik (category_name).
 * Nama yang belum ada disimpan sebagai kategori cabang itu, hanya bila peminta punya akses kelola kategori.
 */
export const resolveContentCategory = async (
  input: { category_id?: unknown; category_name?: unknown },
  owner: CategoryOwner,
  requester: Requester,
  t: Transaction
) => {
  if (typeof input.category_id === 'string' && input.category_id.trim()) {
    const category = await findFlexParamById(input.category_id.trim(), t);
    const usable =
      category && category.type_param === CONTENT_CATEGORY_TYPE && category.active && (category.owner_id === null || category.company_id === owner.company_id);
    if (!usable) throw invalid('category_id', 'Kategori tidak ditemukan');
    return category;
  }

  if (typeof input.category_name !== 'string' || !input.category_name.trim()) throw invalid('category_id', 'Kategori wajib dipilih');
  const name = parseName(input.category_name);
  const existing = await findCategoryByName(name, owner.company_id, t);
  if (existing) {
    if (!existing.active) throw invalid('category_id', `Kategori "${existing.value_param}" sedang nonaktif`);
    return existing;
  }

  if (!(await hasMenuAccess(requester, CONTENT_CATEGORY_MENU, t))) {
    throw invalid('category_id', `Kategori "${name}" belum ada. Pilih dari daftar, atau minta akses menu ${CONTENT_CATEGORY_MENU}.`);
  }
  return createCategory(name, null, owner, requester, t);
};
