import { Op, Transaction, WhereOptions } from 'sequelize';
import {
  createFlexParam,
  findFlexParamById,
  findDuplicateFlexParam,
  updateFlexParam,
  deleteFlexParam,
} from './repository';
import { assertBranchAccess, assertNotOwnerRole, assertSameBranch, findOwnerId, getAllowedBranchIds, getAllowedMenus, resolveBranch, type Requester } from '../access/service';
import { OWNER_ROLE } from '../users/model';
import {
  saveAttachment,
  deleteDocumentService,
} from '../documents/service';
import { NotFoundError, ConflictError, BadRequestError, ForbiddenError } from '../../utils/app-error';
import type { FlexParamCreationAttributes } from './model';
import { syncProductCategoryNames } from '../products/repository';
import { CONTENT_CATEGORY_TYPE } from '../marketing-contents/model';
import { CreateFlexParamInput, UpdateFlexParamInput } from './types';

// type_param yang diakhiri '_OWNER' (CATEGORY_OWNER, ROLE_OWNER, dst) wajib value_param unik per owner_id
const OWNER_SCOPED_SUFFIX = '_OWNER';
const isOwnerScopedTypeParam = (type_param: string): boolean => type_param.endsWith(OWNER_SCOPED_SUFFIX);

const CATEGORY_TYPE_PARAM = 'CATEGORY_OWNER';

// selain itu (menu, satuan, metode bayar, bank, dst) adalah master yang dipakai semua usaha
const assertNotShared = (...type_params: (string | undefined)[]): void => {
  if (type_params.some((type_param) => type_param && !isOwnerScopedTypeParam(type_param))) {
    throw new ForbiddenError('Data master ini dipakai semua usaha, jadi tidak dapat diubah lewat API');
  }
};

/** Yang boleh dibaca peminta: master bersama, dan data usahanya sendiri di cabang yang boleh dikelolanya */
export const visibleFlexParams = async (requester: Requester, t: Transaction): Promise<WhereOptions> => {
  const [owner_id, branchIds] = [await findOwnerId(requester, t), await getAllowedBranchIds(requester, t)];
  const own = {
    [Op.and]: [
      { owner_id },
      // role tidak punya cabang, kategori punya
      ...(branchIds ? [{ company_id: { [Op.or]: [{ [Op.is]: null }, { [Op.in]: branchIds }] } }] : []),
    ],
  };
  // bawaan Luma tanpa pemilik, dan master yang dulu dibuat dari akun seseorang tetapi dipakai semua usaha
  const shared = [{ owner_id: null }, { type_param: { [Op.notRegexp]: `(${OWNER_SCOPED_SUFFIX}|^${CONTENT_CATEGORY_TYPE})$` } }];
  return { [Op.or]: owner_id ? [...shared, own] : shared };
};

const assertOwnFlexParam = async (requester: Requester, flexParam: { owner_id?: string | null }, t: Transaction): Promise<void> => {
  const owner_id = await findOwnerId(requester, t);
  if (!owner_id || flexParam.owner_id !== owner_id) throw new NotFoundError('Flex param tidak ditemukan');
};

// karyawan hanya boleh menulis kategori produk di cabangnya, lewat menu Kategori.
// role menentukan akses semua orang, jadi hanya owner yang boleh mengubahnya
const assertCanWrite = async (
  requester: Requester,
  t: Transaction,
  target: { type_param: string; company_id?: string | null },
  newTypeParam?: string
): Promise<void> => {
  if (requester.role === OWNER_ROLE) return;

  const isCategory = target.type_param === CATEGORY_TYPE_PARAM && (newTypeParam ?? target.type_param) === CATEGORY_TYPE_PARAM;
  const menus = await getAllowedMenus(requester, t);
  if (!isCategory || !menus?.includes('Kategori')) {
    throw new ForbiddenError('Role Anda tidak punya akses untuk mengubah data ini');
  }
  if (target.company_id !== undefined) {
    await assertBranchAccess(requester, target.company_id, t, 'Flex param tidak ditemukan');
  }
};

// level tidak pernah dikirim/dipercaya dari client, selalu dihitung dari header_id:
// - tidak punya header_id → level 1 (root)
// - punya header_id → level = level milik header + 1, header_id wajib valid (exist)
const resolveLevel = async (headerId: string | null | undefined, t: Transaction): Promise<number> => {
  if (!headerId) return 1;

  const header = await findFlexParamById(headerId, t);
  if (!header) {
    throw new BadRequestError('Validasi gagal', [
      { field: 'header_id', message: 'header_id tidak ditemukan' },
    ]);
  }

  return header.level + 1;
};

export const createFlexParamService = async (
  input: CreateFlexParamInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File
) => {
  assertNotShared(input.type_param);
  await assertCanWrite(requester, t, { type_param: input.type_param });
  if (input.type_param === 'ROLE_OWNER') assertNotOwnerRole(input.value_param, 'value_param');

  const id = crypto.randomUUID();
  const owner_id = await findOwnerId(requester, t);
  const level = await resolveLevel(input.header_id, t);
  const company_id =
    input.type_param === CATEGORY_TYPE_PARAM && owner_id
      ? (await resolveBranch(requester, owner_id, input.company_id, t)).id
      : null;

  if (isOwnerScopedTypeParam(input.type_param)) {
    const duplicate = await findDuplicateFlexParam(
      input.type_param,
      input.value_param,
      owner_id,
      t,
      undefined,
      company_id
    );
    if (duplicate) {
      throw new ConflictError('Value param sudah digunakan untuk type param ini', [
        { field: 'value_param', message: 'Value param sudah digunakan untuk type param ini' },
      ]);
    }
  }

  const photo = await saveAttachment(
    file,
    { id: null, url: null },
    { ref_id: id, ref_type: 'FILE_FLEX_PARAM', user_id: input.user_id, email: input.created_by },
    t
  );

  return createFlexParam({
    ...input,
    id,
    owner_id,
    company_id,
    source_param_id: null,
    level,
    photo_id: photo.id,
    photo_url: photo.url,
  } as FlexParamCreationAttributes, t);
};

export const bulkCreateFlexParamService = async (
  inputs: CreateFlexParamInput[],
  requester: Requester,
  t: Transaction,
  files: (Express.Multer.File | undefined)[] = []
) => {
  const results = [];

  for (let i = 0; i < inputs.length; i++) {
    const result = await createFlexParamService(inputs[i]!, requester, t, files[i]);
    results.push(result);
  }

  return results;
};

export const updateFlexParamService = async (
  id: string,
  input: UpdateFlexParamInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const flexParam = await findFlexParamById(id, t);
  if (!flexParam) throw new NotFoundError('Flex param tidak ditemukan');
  assertNotShared(flexParam.type_param, input.type_param);
  await assertOwnFlexParam(requester, flexParam, t);
  await assertCanWrite(requester, t, flexParam, input.type_param);
  assertSameBranch(flexParam.company_id, input.company_id);

  const effectiveTypeParam = input.type_param ?? flexParam.type_param;
  const effectiveValueParam = input.value_param ?? flexParam.value_param;

  if (effectiveTypeParam === 'ROLE_OWNER') assertNotOwnerRole(effectiveValueParam, 'value_param');

  // level dihitung ulang hanya kalau header_id ikut diubah, dan tidak boleh menjadikan dirinya sendiri sebagai header
  let level = flexParam.level;
  if (input.header_id !== undefined && input.header_id !== flexParam.header_id) {
    if (input.header_id === id) {
      throw new BadRequestError('Validasi gagal', [
        { field: 'header_id', message: 'header_id tidak boleh mengacu pada dirinya sendiri' },
      ]);
    }
    level = await resolveLevel(input.header_id, t);
  }

  if (isOwnerScopedTypeParam(effectiveTypeParam)) {
    const duplicate = await findDuplicateFlexParam(
      effectiveTypeParam,
      effectiveValueParam,
      flexParam.owner_id,
      t,
      id,
      flexParam.company_id
    );
    if (duplicate) {
      throw new ConflictError('Value param sudah digunakan untuk type param ini', [
        { field: 'value_param', message: 'Value param sudah digunakan untuk type param ini' },
      ]);
    }
  }

  const photo = await saveAttachment(
    file,
    { id: flexParam.photo_id, url: flexParam.photo_url },
    { ref_id: flexParam.id, ref_type: 'FILE_FLEX_PARAM', user_id: flexParam.user_id, email: input.updated_by },
    t
  );

  const { owner_id, company_id, source_param_id } = flexParam;
  await updateFlexParam(id, { ...input, id, owner_id, company_id, source_param_id, level, photo_id: photo.id, photo_url: photo.url }, t);
  if (effectiveTypeParam === CATEGORY_TYPE_PARAM && effectiveValueParam !== flexParam.value_param) await syncProductCategoryNames([id], t);

  return findFlexParamById(id, t);
};

export const deleteFlexParamService = async (
  id: string,
  deleted_by: string,
  requester: Requester,
  t: Transaction
) => {
  const flexParam = await findFlexParamById(id, t);
  if (!flexParam) throw new NotFoundError('Flex param tidak ditemukan');
  assertNotShared(flexParam.type_param);
  await assertOwnFlexParam(requester, flexParam, t);
  await assertCanWrite(requester, t, flexParam);

  // jika ada photo → hapus document + file fisik dari disk dulu
  if (flexParam.photo_id) {
    await deleteDocumentService(flexParam.photo_id, deleted_by, t);
  }

  await updateFlexParam(id, { deleted_by }, t);
  await deleteFlexParam(id, t);
};
