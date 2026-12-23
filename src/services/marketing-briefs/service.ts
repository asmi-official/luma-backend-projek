import { Op, Transaction, WhereOptions, OrderItem } from 'sequelize';
import {
  createBrief,
  findAllBriefs,
  findBriefById,
  findBriefByName,
  countBriefSummary,
  updateBrief,
  deleteBrief,
} from './repository';
import {
  createBriefAsset,
  findBriefAssetById,
  findAssetsByBriefId,
  findNextAssetPosition,
  updateBriefAsset,
  deleteBriefAsset,
} from '../marketing-brief-assets/repository';
import { BRIEF_ASSET_KINDS, BRIEF_ASSET_FILE_REF_TYPE, type BriefAssetKind } from '../marketing-brief-assets/model';
import type MarketingBriefAsset from '../marketing-brief-assets/model';
import { uploadDocumentService, updateDocumentService, deleteDocumentService } from '../documents/service';
import { findDocumentById } from '../documents/repository';
import { findProductById } from '../products/repository';
import { resolveOwnerId } from '../products/service';
import { assertBranchAccess, assertSameBranch, branchScope, resolveBranch } from '../access/service';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import type MarketingBrief from './model';
import type { MarketingBriefCreationAttributes } from './model';
import {
  CreateBriefInput,
  UpdateBriefInput,
  CreateBriefAssetInput,
  UpdateBriefAssetInput,
  Requester,
} from './types';

const MAX_LIST_ITEMS = 30;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

// field isi brief: bila salah satunya berubah, version naik
const CONTENT_FIELDS = ['brand_name', 'description', 'target_audience', 'brand_colors', 'hashtags', 'notes'] as const;

// JSON dengan key objek terurut: JSONB postgres menyimpan key dengan urutannya sendiri
const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : item
  );

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

// multipart/form-data mengirim boolean sebagai string: "false" / "0" harus jadi false
const toBoolean = (value: unknown): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return !['false', '0', '', 'null'].includes(value.toLowerCase().trim());
  return Boolean(value);
};

const optionalText = (value: unknown, field: string, max?: number): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(field, 'Harus berupa teks');
  const text = value.trim();
  if (max && text.length > max) throw invalid(field, `Maksimal ${max} karakter`);
  return text || null;
};

// array string: item dirapikan, yang kosong & dobel dibuang
const stringList = (value: unknown, field: string): string[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw invalid(field, 'Harus berupa daftar teks');
  }
  const items = [...new Set((value as string[]).map((item) => item.trim()).filter(Boolean))];
  if (items.length > MAX_LIST_ITEMS) throw invalid(field, `Maksimal ${MAX_LIST_ITEMS} isian`);
  return items;
};

const parseColors = (value: unknown): string[] => {
  const colors = stringList(value, 'brand_colors');
  const wrong = colors.find((color) => !HEX_COLOR.test(color));
  if (wrong) throw invalid('brand_colors', `Warna "${wrong}" tidak valid, gunakan format hex seperti #4e5bd6`);
  return colors.map((color) => color.toLowerCase());
};

// hashtag disimpan tanpa spasi & selalu diawali "#"
const parseHashtags = (value: unknown): string[] =>
  [...new Set(stringList(value, 'hashtags').map((tag) => `#${tag.replace(/^#+/, '').replace(/\s+/g, '')}`))].filter(
    (tag) => tag.length > 1
  );

// hanya field yang dikirim yang ikut, supaya update tidak mengosongkan isian lain
const parseBriefFields = (input: CreateBriefInput): Partial<MarketingBriefCreationAttributes> => {
  const fields: Partial<MarketingBriefCreationAttributes> = {};
  if (input.brand_name !== undefined) {
    const brandName = optionalText(input.brand_name, 'brand_name', 150);
    if (!brandName) throw invalid('brand_name', 'Nama brand wajib diisi');
    fields.brand_name = brandName;
  }
  if (input.description !== undefined) fields.description = optionalText(input.description, 'description', 3000);
  if (input.target_audience !== undefined) {
    fields.target_audience = optionalText(input.target_audience, 'target_audience', 500);
  }
  if (input.brand_colors !== undefined) fields.brand_colors = parseColors(input.brand_colors);
  if (input.hashtags !== undefined) fields.hashtags = parseHashtags(input.hashtags);
  if (input.notes !== undefined) fields.notes = optionalText(input.notes, 'notes', 2000);
  if (input.is_active !== undefined) fields.is_active = toBoolean(input.is_active);
  return fields;
};

const assertUniqueBrandName = async (brand_name: string, company_id: string | null, t: Transaction, excludeId?: string) => {
  const duplicate = await findBriefByName(brand_name, company_id, t, excludeId);
  if (duplicate) {
    throw new ConflictError('Nama brand sudah dipakai', [{ field: 'brand_name', message: 'Nama brand sudah dipakai brief lain' }]);
  }
};

const getOwnedBrief = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const brief = await findBriefById(id, t);
  if (!brief || brief.owner_id !== owner_id) throw new NotFoundError('Brief tidak ditemukan');
  await assertBranchAccess(requester, brief.company_id, t, 'Brief tidak ditemukan');
  return brief;
};

/** Brief untuk membuat konten atau jadwal: aktif dan warna brand-nya sudah diisi */
export const resolveUsableBrief = async (id: unknown, requester: Requester, t: Transaction) => {
  if (typeof id !== 'string' || !id.trim()) throw invalid('brief_id', 'Brief wajib dipilih');
  const { owner_id } = await resolveOwnerId(requester, t);
  const brief = await findBriefById(id.trim(), t);
  if (!brief || brief.owner_id !== owner_id) throw invalid('brief_id', 'Brief tidak ditemukan');
  await assertBranchAccess(requester, brief.company_id, t, 'Brief tidak ditemukan');
  if (!brief.is_active) throw invalid('brief_id', `Brief ${brief.brand_name} sedang nonaktif`);
  // tanpa warna brand, AI cenderung meniru warna gambar referensi
  if (brief.brand_colors.length === 0) {
    throw invalid('brief_id', `Isi Warna Brand di brief ${brief.brand_name} dulu: gambar AI memakai warna itu`);
  }
  return brief;
};

// ---------- Brief ----------

export const createBriefService = async (input: CreateBriefInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
  const fields = parseBriefFields({ ...input, brand_name: input.brand_name ?? '' });
  await assertUniqueBrandName(fields.brand_name!, company_id, t);

  const created = await createBrief(
    {
      ...fields,
      brand_name: fields.brand_name!,
      version: 1,
      user_id: requester.user_id,
      owner_id,
      company_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  return findBriefById(created.id, t);
};

export const getAllBriefsService = async (
  requester: { user_id: string; role: string },
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction,
  search?: string,
  company_id?: string
) => {
  const { owner_id } = await resolveOwnerId(requester, t);

  const scope = await branchScope(requester, owner_id, company_id, t);
  const keyword = search?.trim();
  const effectiveWhere = {
    ...where,
    ...scope,
    ...(keyword && { brand_name: { [Op.iLike]: '%' + keyword + '%' } }),
  };

  const { rows, count } = await findAllBriefs(effectiveWhere, order, page, limit, t);
  // ringkasan untuk seluruh brief cabang itu, tidak ikut filter
  const summary = await countBriefSummary(scope, t);

  return { rows, count, summary };
};

export const getBriefByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  return getOwnedBrief(id, requester, t);
};

export const updateBriefService = async (id: string, input: UpdateBriefInput, requester: Requester, t: Transaction) => {
  const brief = await getOwnedBrief(id, requester, t);
  assertSameBranch(brief.company_id, input.company_id);

  const fields = parseBriefFields(input);
  if (fields.brand_name && fields.brand_name.toLowerCase() !== brief.brand_name.toLowerCase()) {
    await assertUniqueBrandName(fields.brand_name, brief.company_id, t, id);
  }

  // versi baru hanya bila isinya benar-benar berbeda; form mengirim semua field setiap kali disimpan,
  // dan mengaktifkan/menonaktifkan tidak dihitung
  const contentChanged = CONTENT_FIELDS.some(
    (field) => fields[field] !== undefined && stableJson(fields[field]) !== stableJson(brief.get(field))
  );

  await updateBrief(
    id,
    {
      ...fields,
      ...(contentChanged && { version: brief.version + 1 }),
      updated_by: requester.email,
    },
    t
  );

  return findBriefById(id, t);
};

export const deleteBriefService = async (id: string, requester: Requester, t: Transaction) => {
  await getOwnedBrief(id, requester, t);

  for (const asset of await findAssetsByBriefId(id, t)) {
    await removeAssetFile(asset, requester.email, t);
    await deleteBriefAsset(asset.id, requester.email, t);
  }
  await deleteBrief(id, requester.email, t);
};

// ---------- Aset ----------

const parseKind = (value: unknown, fallback?: BriefAssetKind): BriefAssetKind => {
  if ((value === undefined || value === '') && fallback) return fallback;
  if (typeof value !== 'string' || !BRIEF_ASSET_KINDS.includes(value as BriefAssetKind)) {
    throw invalid('kind', `Jenis aset harus salah satu dari: ${BRIEF_ASSET_KINDS.join(', ')}`);
  }
  return value as BriefAssetKind;
};

// produk cabang pemilik brief yang sudah punya foto
const resolveProductPhoto = async (product_id: string, brief: MarketingBrief, t: Transaction) => {
  const product = await findProductById(product_id.trim(), t);
  if (!product || product.owner_id !== brief.owner_id || product.company_id !== brief.company_id) throw invalid('product_id', 'Produk tidak ditemukan');
  if (!product.photo_url) throw invalid('product_id', `Produk ${product.name} belum punya foto`);
  return { product_id: product.id, file_id: product.photo_id ?? null, file_url: product.photo_url, name: product.name };
};

// file milik aset ini sendiri (hasil upload di sini), bukan foto Produk yang dipinjam
const ownsFile = async (asset: MarketingBriefAsset, t: Transaction) => {
  if (!asset.file_id) return false;
  const document = await findDocumentById(asset.file_id, t);
  return document?.ref_type === BRIEF_ASSET_FILE_REF_TYPE && document.ref_id === asset.id;
};

const removeAssetFile = async (asset: MarketingBriefAsset, deleted_by: string, t: Transaction) => {
  if (await ownsFile(asset, t)) await deleteDocumentService(asset.file_id!, deleted_by, t);
};

// brief-nya sudah dipastikan milik peminta lebih dulu
const getOwnedAsset = async (briefId: string, assetId: string, t: Transaction) => {
  const asset = await findBriefAssetById(assetId, t);
  if (!asset || asset.brief_id !== briefId) throw new NotFoundError('Aset tidak ditemukan');
  return asset;
};

export const createBriefAssetService = async (
  briefId: string,
  input: CreateBriefAssetInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const brief = await getOwnedBrief(briefId, requester, t);

  const kind = parseKind(input.kind);
  const name = optionalText(input.name, 'name', 150);
  if (file && !file.mimetype.startsWith('image/')) throw invalid('file', 'Aset harus berupa gambar');
  if (!file && !input.product_id?.trim()) throw invalid('file', 'Unggah gambar atau pilih produk');

  const id = crypto.randomUUID();
  let source: { product_id: string | null; file_id: string | null; file_url: string; name: string | null };

  if (file) {
    const document = await uploadDocumentService(
      file,
      {
        user_id: requester.user_id,
        created_by: requester.email,
        updated_by: requester.email,
        ref_id: id,
        ref_type: BRIEF_ASSET_FILE_REF_TYPE,
      },
      t
    );
    // produk boleh tetap ditautkan walau gambarnya diunggah sendiri (mis. foto produk versi lain)
    const product = input.product_id?.trim() ? await resolveProductPhoto(input.product_id, brief, t) : null;
    source = { product_id: product?.product_id ?? null, file_id: document.id, file_url: document.file_url, name: null };
  } else {
    source = await resolveProductPhoto(input.product_id!, brief, t);
  }

  await createBriefAsset(
    {
      id,
      brief_id: briefId,
      kind,
      name: name ?? source.name,
      product_id: source.product_id,
      file_id: source.file_id,
      file_url: source.file_url,
      position: await findNextAssetPosition(briefId, t),
      user_id: requester.user_id,
      owner_id: brief.owner_id,
      created_by: requester.email,
      updated_by: requester.email,
    },
    t
  );

  return findBriefAssetById(id, t);
};

export const updateBriefAssetService = async (
  briefId: string,
  assetId: string,
  input: UpdateBriefAssetInput,
  requester: Requester,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const brief = await getOwnedBrief(briefId, requester, t);
  const asset = await getOwnedAsset(briefId, assetId, t);

  const changes: Partial<MarketingBriefAsset> = {};
  if (input.kind !== undefined) changes.kind = parseKind(input.kind, asset.kind);
  if (input.name !== undefined) changes.name = optionalText(input.name, 'name', 150);
  if (input.is_active !== undefined) changes.is_active = toBoolean(input.is_active);
  if (input.position !== undefined) {
    const position = Number(input.position);
    if (!Number.isInteger(position) || position < 0) throw invalid('position', 'Urutan harus bilangan bulat 0 atau lebih');
    changes.position = position;
  }

  if (file) {
    if (!file.mimetype.startsWith('image/')) throw invalid('file', 'Aset harus berupa gambar');
    // file sendiri diganti di tempat (file lama di disk dihapus); foto produk yang dipinjam tidak disentuh
    const document = (await ownsFile(asset, t))
      ? await updateDocumentService(
          asset.file_id!,
          { updated_by: requester.email, ref_id: asset.id, ref_type: BRIEF_ASSET_FILE_REF_TYPE },
          t,
          file
        )
      : await uploadDocumentService(
          file,
          {
            user_id: requester.user_id,
            created_by: requester.email,
            updated_by: requester.email,
            ref_id: asset.id,
            ref_type: BRIEF_ASSET_FILE_REF_TYPE,
          },
          t
        );
    if (document) {
      changes.file_id = document.id;
      changes.file_url = document.file_url;
    }
  }

  if (input.product_id !== undefined) {
    if (!input.product_id.trim()) {
      // lepas dari produk: aset yang tidak punya file sendiri tidak punya gambar lagi
      if (!file && !(await ownsFile(asset, t))) throw invalid('file', 'Unggah gambar pengganti sebelum melepas produk');
      changes.product_id = null;
    } else {
      const product = await resolveProductPhoto(input.product_id, brief, t);
      changes.product_id = product.product_id;
      // tanpa file baru: gambar mengikuti foto produk yang dipilih (file sendiri yang lama dihapus)
      if (!file) {
        await removeAssetFile(asset, requester.email, t);
        changes.file_id = product.file_id;
        changes.file_url = product.file_url;
      }
    }
  }

  await updateBriefAsset(assetId, { ...changes, updated_by: requester.email }, t);
  return findBriefAssetById(assetId, t);
};

export const deleteBriefAssetService = async (briefId: string, assetId: string, requester: Requester, t: Transaction) => {
  await getOwnedBrief(briefId, requester, t);
  const asset = await getOwnedAsset(briefId, assetId, t);

  await removeAssetFile(asset, requester.email, t);
  await deleteBriefAsset(assetId, requester.email, t);
};
