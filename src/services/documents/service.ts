import { Transaction } from 'sequelize';
import path from 'path';
import fs from 'fs';
import { createDocument, findDocumentById, updateDocument, deleteDocument, deleteDocuments, bulkCreateDocument, bulkUpdateDocument, findDocumentByIds, findDocumentsByUploader, purgeDocuments } from './repository';
import { NotFoundError } from '../../utils/app-error';
import { findOwnerId, resolveOwnerId, type Requester } from '../access/service';
import { findUsersByIds } from '../users/repository';
import { UploadDocumentInput, UpdateDocumentInput } from './types';

const getUploadDir = () => path.resolve(process.env.PATH_FILE_UPLOAD?.trim() ?? 'files');

/** Nama file baru yang unik di folder upload, beserta alamat publiknya */
const newFileLocation = (originalName: string): { fileUrl: string; filePath: string } => {
  const uniqueName = `${crypto.randomUUID()}${path.extname(originalName)}`;
  const filePath = path.join(getUploadDir(), uniqueName);
  const uploadFolder = process.env.PATH_FILE_UPLOAD?.trim() ?? 'files';
  const baseUrl = process.env.BASE_URL ?? 'http://localhost:4000';
  const fileUrl = `${baseUrl}/${uploadFolder}/${uniqueName}`;

  return { fileUrl, filePath };
};

const saveFileToDisk = (file: Express.Multer.File): { fileUrl: string; filePath: string } => {
  fs.mkdirSync(getUploadDir(), { recursive: true });
  const location = newFileLocation(file.originalname);
  fs.writeFileSync(location.filePath, file.buffer);
  return location;
};

const deleteFileFromDisk = (fileUrl: string): void => {
  // ekstrak nama file dari URL lalu cari di disk
  const uniqueName = fileUrl.split('/').pop() ?? '';
  const filePath = path.join(getUploadDir(), uniqueName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
};

// isi file hasil upload dari disk berdasarkan file_url-nya (null bila file sudah tidak ada)
export const readDocumentFile = (fileUrl: string): Buffer | null => {
  const filePath = path.join(getUploadDir(), path.basename(fileUrl.split('?')[0] ?? ''));
  return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
};

/** Apakah dua file hasil upload isinya sama persis */
export const isSameFile = (urlA: string | null, urlB: string | null): boolean => {
  const [a, b] = [urlA, urlB].map((url) => (url ? readDocumentFile(url) : null));
  return !!a && !!b && a.equals(b);
};

export const uploadDocumentService = async (
  file: Express.Multer.File,
  input: UploadDocumentInput,
  t: Transaction
) => {
  const { fileUrl } = saveFileToDisk(file);

  return createDocument({
    file_name: file.originalname,
    file_url: fileUrl,
    file_type: file.mimetype,
    user_id: input.user_id,
    created_by: input.created_by,
    updated_by: input.updated_by,
    ref_id: input.ref_id ?? null,
    ref_type: input.ref_type ?? null,
  }, t);
};

/**
 * Dokumen hanya mencatat pengunggahnya, jadi pemilik usahanya dibaca dari akun itu. Dokumen usaha lain
 * diperlakukan seperti tidak ada. Untuk service lain yang sudah memeriksa pemilik datanya, ini tidak perlu.
 */
export const assertOwnDocuments = async (
  ids: string[],
  requester: Requester,
  t: Transaction,
  { allowMissing = false } = {}
): Promise<void> => {
  if (ids.length === 0) return;
  const documents = await findDocumentByIds([...new Set(ids)], t);
  if (!allowMissing && documents.length !== new Set(ids).size) throw new NotFoundError('Dokumen tidak ditemukan');

  const owner_id = await resolveOwnerId(requester, t);
  const uploaderIds = [...new Set(documents.map((document) => document.user_id))].filter((id) => id !== owner_id);
  const uploaders = await findUsersByIds(uploaderIds, t);
  const owners = await Promise.all(uploaders.map(({ id, role }) => findOwnerId({ user_id: id, role }, t)));
  if (uploaders.length !== uploaderIds.length || owners.some((id) => id !== owner_id)) {
    throw new NotFoundError('Dokumen tidak ditemukan');
  }
};

export const getDocumentService = async (id: string, requester: Requester, t: Transaction) => {
  await assertOwnDocuments([id], requester, t);
  const document = await findDocumentById(id, t);
  if (!document) throw new NotFoundError('Dokumen tidak ditemukan');
  return document;
};

export const updateDocumentService = async (
  id: string,
  input: UpdateDocumentInput,
  t: Transaction,
  file?: Express.Multer.File
) => {
  const document = await findDocumentById(id, t);
  if (!document) throw new NotFoundError('Dokumen tidak ditemukan');

  const updateData: Partial<UpdateDocumentInput & {
    file_name: string;
    file_url: string;
    file_type: string;
  }> = { ...input };

  // jika ada file baru, hapus file lama lalu tulis file baru ke disk dengan UUID
  if (file) {
    deleteFileFromDisk(document.file_url);
    updateData.file_name = file.originalname;
    updateData.file_url = saveFileToDisk(file).fileUrl;
    updateData.file_type = file.mimetype;
  }

  await updateDocument(id, updateData, t);
  return findDocumentById(id, t);
};

type StoredFile = { id: string | null; url: string | null };

/**
 * Satu lampiran milik sebuah baris (foto produk, bukti belanja): file baru menimpa yang lama,
 * dan tanpa file baru lampiran lamanya tetap.
 */
export const saveAttachment = async (
  file: Express.Multer.File | undefined,
  current: StoredFile,
  owner: { ref_id: string; ref_type: string; user_id: string; email: string },
  t: Transaction
): Promise<StoredFile> => {
  if (!file) return current;
  const { ref_id, ref_type, user_id, email } = owner;

  if (current.id) {
    const document = await updateDocumentService(current.id, { updated_by: email, ref_id, ref_type }, t, file);
    return { id: current.id, url: document?.file_url ?? current.url };
  }
  const document = await uploadDocumentService(file, { user_id, created_by: email, updated_by: email, ref_id, ref_type }, t);
  return { id: document.id, url: document.file_url };
};

/**
 * Lampiran yang sama untuk baris lain (ref_id). Filenya ikut digandakan, supaya mengganti atau menghapus
 * salah satunya tidak menghilangkan gambar yang lain. Lampiran yang filenya sudah tidak ada dilewati.
 */
export const copyAttachments = async (
  items: { document_id: string; ref_id: string }[],
  { user_id, email }: { user_id: string; email: string },
  t: Transaction,
  onProgress: (count: number) => void = () => undefined
): Promise<Map<string, { id: string; url: string }>> => {
  const documents = await findDocumentByIds([...new Set(items.map((item) => item.document_id))], t);
  const documentById = new Map(documents.map((document) => [document.id, document]));
  const rows = [];

  for (const { document_id, ref_id } of items) {
    onProgress(1);
    const document = documentById.get(document_id);
    const source = document && path.join(getUploadDir(), path.basename(document.file_url));
    if (!document || !source || !fs.existsSync(source)) continue;

    const { fileUrl, filePath } = newFileLocation(source);
    await fs.promises.copyFile(source, filePath);
    const { file_name, file_type, ref_type } = document;
    rows.push({ id: crypto.randomUUID() as string, file_name, file_type, file_url: fileUrl, ref_id, ref_type, user_id, created_by: email, updated_by: email });
  }

  await bulkCreateDocument(rows, t);
  return new Map(rows.map((row) => [row.ref_id, { id: row.id, url: row.file_url }]));
};

export const bulkUploadDocumentService = async (
  files: Express.Multer.File[],
  input: UploadDocumentInput,
  t: Transaction
) => {
  const data = files.map((file) => ({
    file_name: file.originalname,
    file_url: saveFileToDisk(file).fileUrl,
    file_type: file.mimetype,
    user_id: input.user_id,
    created_by: input.created_by,
    updated_by: input.updated_by,
    ref_id: input.ref_id ?? null,
    ref_type: input.ref_type ?? null,
  }));

  return bulkCreateDocument(data, t);
};

export const bulkUpdateDocumentService = async (
  ids: string[],
  input: Pick<UpdateDocumentInput, 'updated_by' | 'ref_id' | 'ref_type'>,
  t: Transaction
) => {
  return bulkUpdateDocument(ids, input, t);
};

// bulk upsert: file dengan id yang ada → update (ganti file lama), yang tidak ada → create baru
export interface BulkUpsertItem {
  id?: string;
  file: Express.Multer.File;
  ref_id?: string;
  ref_type?: string;
}

export const bulkUpsertDocumentService = async (
  items: BulkUpsertItem[],
  input: UploadDocumentInput,
  t: Transaction
) => {
  const { email, user_id } = { email: input.created_by, user_id: input.user_id };

  // pisahkan item yang punya id dan yang tidak
  const withId = items.filter((item) => item.id);
  const withoutId = items.filter((item) => !item.id);

  // cek id yang benar-benar ada di database
  const existingIds = withId.map((item) => item.id as string);
  const existingDocs = await findDocumentByIds(existingIds, t);
  const existingDocMap = new Map(existingDocs.map((doc) => [doc.id, doc]));

  const toCreate: BulkUpsertItem[] = [...withoutId];
  const toUpdate: BulkUpsertItem[] = [];

  for (const item of withId) {
    if (existingDocMap.has(item.id!)) {
      toUpdate.push(item);
    } else {
      // id dikirim tapi tidak ditemukan di DB → treat sebagai create baru
      toCreate.push(item);
    }
  }

  // update: hapus file lama, simpan file baru
  for (const item of toUpdate) {
    const doc = existingDocMap.get(item.id!)!;
    deleteFileFromDisk(doc.file_url);

    await updateDocument(item.id!, {
      file_name: item.file.originalname,
      file_url: saveFileToDisk(item.file).fileUrl,
      file_type: item.file.mimetype,
      updated_by: email,
      ref_id: item.ref_id ?? doc.ref_id,
      ref_type: item.ref_type ?? doc.ref_type,
    }, t);
  }

  // create: simpan file baru ke disk lalu insert ke DB
  const createData = toCreate.map((item) => ({
    file_name: item.file.originalname,
    file_url: saveFileToDisk(item.file).fileUrl,
    file_type: item.file.mimetype,
    user_id,
    created_by: email,
    updated_by: email,
    ref_id: item.ref_id ?? null,
    ref_type: item.ref_type ?? null,
  }));

  const created = createData.length > 0 ? await bulkCreateDocument(createData, t) : [];

  return {
    created: created.length,
    updated: toUpdate.length,
  };
};

export const deleteDocumentService = async (id: string, deleted_by: string, t: Transaction) => {
  const document = await findDocumentById(id, t);
  if (!document) throw new NotFoundError('Dokumen tidak ditemukan');

  await updateDocument(id, { deleted_by }, t);
  await deleteDocument(id, t);

  // hapus file fisik dari disk setelah soft delete berhasil
  deleteFileFromDisk(document.file_url);
};

/** Menghapus banyak dokumen sekaligus beserta filenya */
export const deleteDocumentsService = async (ids: string[], deleted_by: string, t: Transaction): Promise<void> => {
  if (ids.length === 0) return;
  const documents = await findDocumentByIds(ids, t);
  await bulkUpdateDocument(ids, { deleted_by }, t);
  await deleteDocuments(ids, t);
  documents.forEach((document) => deleteFileFromDisk(document.file_url));
};

/** Menghapus permanen semua file yang diunggah satu akun, beserta catatannya */
export const purgeUploadsService = async (user_id: string, t: Transaction): Promise<void> => {
  const documents = await findDocumentsByUploader(user_id, t);
  await purgeDocuments(documents.map((document) => document.id), t);
  documents.forEach((document) => deleteFileFromDisk(document.file_url));
};
