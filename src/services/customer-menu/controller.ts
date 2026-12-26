import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getCustomerMenuService } from './service';

export const getCustomerMenu = async (req: Request, res: Response): Promise<void> => {
  const t = await sequelize.transaction();
  try {
    const result = await getCustomerMenuService(req.params['company_id'] as string, t);
    await t.commit();
    sendSuccess(res, result, 'Berhasil mengambil menu');
  } catch (err) {
    await t.rollback();
    handleError(err, res);
  }
};
