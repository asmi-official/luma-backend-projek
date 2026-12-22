import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  generateContentService,
  getAllContentsService,
  getContentByIdService,
  updateContentService,
  reviewContentService,
  regenerateContentService,
  resumeContentService,
  updateSceneService,
  regenerateSceneService,
  deleteContentService,
} from './service';
import { sendSuccess, sendCreated, sendPaginated, parsePagination } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { parseSortQuery, buildOrderFromSort } from '../../utils/query-filter';
import type { ContentListQuery } from './types';

const CONTENT_SORTABLE_KEYS = ['created_at', 'updated_at', 'finished_at', 'status'] as const;

// Buat Konten (tanpa jadwal): konten masuk antrean AI, lalu ditayangkan ke akun yang dipilih
export const generateContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await generateContentService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Konten masuk antrean AI');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getAllContents = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { status, schedule_id, platform_id, category_id, brief_id, sort, order } = req.query as ContentListQuery & { sort?: string; order?: string };
    const orderBy = buildOrderFromSort(parseSortQuery(sort, order), CONTENT_SORTABLE_KEYS);

    const { rows, count, countByStatus } = await getAllContentsService(
      { user_id, role },
      { status, schedule_id, platform_id, category_id, brief_id },
      orderBy,
      page,
      limit,
      t
    );

    await t.commit();
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil data konten', { count_by_status: countByStatus });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const getContentById = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { user_id, role } = req.user!;

    const result = await getContentByIdService(req.params['id'] as string, { user_id, role }, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil detail konten');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateContentService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Caption berhasil disimpan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

const review = (decision: 'approved' | 'rejected', message: string) => async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await reviewContentService(req.params['id'] as string, decision, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, message);
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const approveContent = review('approved', 'Konten disetujui');
export const rejectContent = review('rejected', 'Konten ditolak');

export const regenerateContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await regenerateContentService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Konten masuk antrean AI lagi');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteContentService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Konten berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// video: lanjutkan adegan yang gagal / belum jadi
export const resumeContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await resumeContentService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Video dilanjutkan');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateScene = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateSceneService(req.params['id'] as string, req.params['sceneId'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Adegan diubah, video disusun ulang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const regenerateScene = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await regenerateSceneService(req.params['id'] as string, req.params['sceneId'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Adegan dibuat ulang');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
