import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getManualBriefService, submitManualContentService } from './manual';

// bahan untuk mengerjakan konten ini di AI mana saja: perintah siap tempel dan gambar contohnya
export const getManualBrief = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getManualBriefService(req.params['id'] as string, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil brief konten');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};

// multipart/form-data: gambar di field "images", urut sesuai slide
export const submitManualContent = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const result = await submitManualContentService(req.params['id'] as string, req.body ?? {}, files, req.user!, t);

    await t.commit();
    sendSuccess(res, result, 'Gambar konten berhasil diunggah');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
