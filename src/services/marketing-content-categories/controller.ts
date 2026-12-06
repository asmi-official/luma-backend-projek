import type { Request, Response } from 'express';
import sequelize from '../../databases';
import {
  getContentCategoriesService,
  createContentCategoryService,
  updateContentCategoryService,
  deleteContentCategoryService,
} from './service';
import { sendSuccess, sendCreated } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';

// daftar kategori + can_manage: FE memakainya untuk menentukan kolom kategori bisa diketik atau hanya dipilih
export const getContentCategories = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const { rows, can_manage } = await getContentCategoriesService({ user_id, role, email }, t);

    await t.commit();
    res.status(200).json({ status: 'success', message: 'Berhasil mengambil data kategori konten', data: rows, can_manage });
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const createContentCategory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await createContentCategoryService(req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendCreated(res, result, 'Kategori berhasil dibuat');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const updateContentCategory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    const result = await updateContentCategoryService(req.params['id'] as string, req.body ?? {}, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, result, 'Kategori berhasil diupdate');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

export const deleteContentCategory = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const { email, user_id, role } = req.user!;

    await deleteContentCategoryService(req.params['id'] as string, { user_id, role, email }, t);

    await t.commit();
    sendSuccess(res, null, 'Kategori berhasil dihapus');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
