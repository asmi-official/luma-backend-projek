import path from 'path';
import { Op, Transaction } from 'sequelize';
import {
  createAssetFolder,
  findAllAssetFolders,
  findAssetFolderById,
  findAssetFolderByName,
  updateAssetFolder,
  deleteAssetFolder,
} from '../marketing-asset-folders/repository';
import { createAsset, findAllAssets, findAssetById, countAssetsInFolder, updateAsset, deleteAsset } from './repository';
import { countReferencesByAsset } from '../marketing-content-references/repository';
import {
  MARKETING_ASSET_FILE_REF_TYPE,
  MARKETING_ASSET_MEDIA_TYPES,
  MARKETING_ASSET_THUMBNAIL_REF_TYPE,
  type MarketingAssetMediaType,
} from './model';
import type MarketingAsset from './model';
import { MEDIA_IMAGE_MIME_TYPES, MEDIA_VIDEO_MIME_TYPES } from '../../config/multer';
import { uploadDocumentService, deleteDocumentService } from '../documents/service';
import { resolveOwnerId } from '../products/service';
import { assertBranchAccess, assertSameBranch, branchScope, resolveBranch } from '../access/service';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import type { AssetListQuery, CreateAssetFolderInput, CreateAssetInput, Requester, UpdateAssetFolderInput, UpdateAssetInput } from './types';

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const requiredText = (value: unknown, field: string, label: string, max: number): string => {
  if (typeof value !== 'string' || !value.trim()) throw invalid(field, `${label} wajib diisi`);
  const text = value.trim();
  if (text.length > max) throw invalid(field, `Maksimal ${max} karakter`);
  return text;
};

const getOwnedFolder = async (id: unknown, requester: Requester, t: Transaction, field = 'id') => {
  const { owner_id } = await resolveOwnerId(requester, t);
  if (typeof id !== 'string' || !id.trim()) throw invalid(field, 'Folder wajib dipilih');
  const folder = await findAssetFolderById(id.trim(), t);
  if (!folder || folder.owner_id !== owner_id) {
    if (field === 'id') throw new NotFoundError('Folder tidak ditemukan');
    throw invalid(field, 'Folder tidak ditemukan');
  }
  await assertBranchAccess(requester, folder.company_id, t, 'Folder tidak ditemukan');
  return folder;
};

const assertUniqueFolderName = async (name: string, company_id: string | null, t: Transaction, excludeId?: string) => {
  if (await findAssetFolderByName(name, company_id, t, excludeId)) {
    throw new ConflictError('Nama folder sudah dipakai', [{ field: 'name', message: 'Nama folder sudah dipakai folder lain' }]);
  }
};

// ---------- Folder ----------

export const getAssetFoldersService = async (requester: { user_id: string; role: string }, company_id: string | undefined, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  return findAllAssetFolders(await branchScope(requester, owner_id, company_id, t), t);
};

export const createAssetFolderService = async (input: CreateAssetFolderInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
  const name = requiredText(input.name, 'name', 'Nama folder', 100);
  await assertUniqueFolderName(name, company_id, t);

  return createAssetFolder(
    { name, user_id: requester.user_id, owner_id, company_id, created_by: requester.email, updated_by: requester.email },
    t
  );
};

export const updateAssetFolderService = async (id: string, input: UpdateAssetFolderInput, requester: Requester, t: Transaction) => {
  const { company_id } = await getOwnedFolder(id, requester, t);
  assertSameBranch(company_id, input.company_id);
  const name = requiredText(input.name, 'name', 'Nama folder', 100);
  await assertUniqueFolderName(name, company_id, t, id);

  await updateAssetFolder(id, { name, updated_by: requester.email }, t);
  return findAssetFolderById(id, t);
};

// folder yang masih berisi aset tidak bisa dihapus, supaya aset tidak hilang tanpa sengaja
export const deleteAssetFolderService = async (id: string, requester: Requester, t: Transaction) => {
  await getOwnedFolder(id, requester, t);
  const assetCount = await countAssetsInFolder(id, t);
  if (assetCount > 0) {
    throw new ConflictError('Folder masih berisi aset', [
      { field: 'id', message: `Folder masih berisi ${assetCount} aset. Pindahkan atau hapus asetnya dulu.` },
    ]);
  }
  await deleteAssetFolder(id, requester.email, t);
};

// ---------- Aset ----------

const mediaTypeOf = (mimetype: string): MarketingAssetMediaType | null => {
  if (MEDIA_IMAGE_MIME_TYPES.includes(mimetype)) return 'image';
  if (MEDIA_VIDEO_MIME_TYPES.includes(mimetype)) return 'video';
  return null;
};

// nama bawaan = nama file tanpa ekstensi
const defaultAssetName = (file: Express.Multer.File) =>
  (path.parse(file.originalname).name.trim() || 'Aset').slice(0, 150);

const getOwnedAsset = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const asset = await findAssetById(id, t);
  if (!asset || asset.owner_id !== owner_id) throw new NotFoundError('Aset tidak ditemukan');
  await assertBranchAccess(requester, asset.company_id, t, 'Aset tidak ditemukan');
  return asset;
};

export const getAssetsService = async (
  requester: { user_id: string; role: string },
  query: AssetListQuery,
  page: number,
  limit: number,
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const where = await branchScope(requester, owner_id, query.company_id, t);

  if (query.folder_id) Object.assign(where, { folder_id: query.folder_id });
  if (query.media_type) {
    if (!MARKETING_ASSET_MEDIA_TYPES.includes(query.media_type as MarketingAssetMediaType)) {
      throw invalid('media_type', 'Jenis aset harus image atau video');
    }
    Object.assign(where, { media_type: query.media_type });
  }
  const keyword = query.search?.trim();
  if (keyword) Object.assign(where, { name: { [Op.iLike]: '%' + keyword + '%' } });

  return findAllAssets(where, page, limit, t);
};

export const createAssetService = async (
  input: CreateAssetInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File,
  thumbnail?: Express.Multer.File
) => {
  // cabang aset mengikuti foldernya
  const { id: folder_id, owner_id, company_id } = await getOwnedFolder(input.folder_id, requester, t, 'folder_id');

  if (!file) throw invalid('file', 'Pilih gambar atau video');
  const media_type = mediaTypeOf(file.mimetype);
  if (!media_type) throw invalid('file', 'Aset harus berupa gambar atau video');
  if (thumbnail && (media_type !== 'video' || !MEDIA_IMAGE_MIME_TYPES.includes(thumbnail.mimetype))) {
    throw invalid('thumbnail', 'Thumbnail hanya untuk video dan harus berupa gambar');
  }
  const name = input.name?.trim() ? requiredText(input.name, 'name', 'Nama aset', 150) : defaultAssetName(file);

  const id = crypto.randomUUID();
  const fileInput = { user_id: requester.user_id, created_by: requester.email, updated_by: requester.email, ref_id: id };
  const document = await uploadDocumentService(file, { ...fileInput, ref_type: MARKETING_ASSET_FILE_REF_TYPE }, t);
  const thumbnailDocument = thumbnail
    ? await uploadDocumentService(thumbnail, { ...fileInput, ref_type: MARKETING_ASSET_THUMBNAIL_REF_TYPE }, t)
    : null;

  await createAsset(
    {
      id,
      folder_id,
      name,
      media_type,
      mime_type: file.mimetype,
      file_id: document.id,
      file_url: document.file_url,
      thumbnail_file_id: thumbnailDocument?.id ?? null,
      thumbnail_url: thumbnailDocument?.file_url ?? null,
      user_id: requester.user_id,
      owner_id,
      company_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  return findAssetById(id, t);
};

export const updateAssetService = async (id: string, input: UpdateAssetInput, requester: Requester, t: Transaction) => {
  const { company_id } = await getOwnedAsset(id, requester, t);

  const changes: Partial<MarketingAsset> = {};
  if (input.name !== undefined) changes.name = requiredText(input.name, 'name', 'Nama aset', 150);
  if (input.folder_id !== undefined) {
    const folder = await getOwnedFolder(input.folder_id, requester, t, 'folder_id');
    if (folder.company_id !== company_id) throw invalid('folder_id', 'Folder ini milik cabang lain');
    changes.folder_id = folder.id;
  }

  await updateAsset(id, { ...changes, updated_by: requester.email }, t);
  return findAssetById(id, t);
};

// file di disk hanya dihapus bila aset tidak pernah dipakai sebagai referensi konten,
// supaya riwayat konten tetap bisa menampilkan referensinya
export const deleteAssetService = async (id: string, requester: Requester, t: Transaction) => {
  const asset = await getOwnedAsset(id, requester, t);

  if ((await countReferencesByAsset(id, t)) === 0) {
    await deleteDocumentService(asset.file_id, requester.email, t);
    if (asset.thumbnail_file_id) await deleteDocumentService(asset.thumbnail_file_id, requester.email, t);
  }
  await deleteAsset(id, requester.email, t);
};
