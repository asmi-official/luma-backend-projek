import type { Request, Response } from 'express';
import sequelize from '../../databases';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { closeShiftService, getCurrentShiftService, getShiftService, getShiftsService, openShiftService } from './service';

const branchOf = (req: Request) => (req.query['company_id'] ? String(req.query['company_id']) : undefined);

export const getCurrentShift = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await sequelize.transaction((t) => getCurrentShiftService(branchOf(req), req.user!, t)), 'Berhasil mengambil kasir yang buka');
  } catch (err) {
    handleError(err, res);
  }
};

export const openShift = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await sequelize.transaction((t) => openShiftService(req.body, req.user!, t)), 'Kasir dibuka');
  } catch (err) {
    handleError(err, res);
  }
};

export const closeShift = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await sequelize.transaction((t) => closeShiftService(req.params['id'] as string, req.body, req.user!, t)), 'Kasir ditutup');
  } catch (err) {
    handleError(err, res);
  }
};

export const getShift = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await sequelize.transaction((t) => getShiftService(String(req.params['id']), req.user!, t)), 'Berhasil mengambil laporan tutup kasir');
  } catch (err) {
    handleError(err, res);
  }
};

export const getShifts = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { shifts, count } = await sequelize.transaction((t) => getShiftsService(branchOf(req), req.user!, page, limit, t));
    sendPaginated(res, shifts, count, { page, limit }, 'Berhasil mengambil riwayat tutup kasir');
  } catch (err) {
    handleError(err, res);
  }
};
