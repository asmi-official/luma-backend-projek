import type { Request, Response } from 'express';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import {
  cancelProductionService,
  finishProductionService,
  getMaterialPlanService,
  getProductionService,
  getProductionsService,
  startProductionService,
} from './service';
import type { MaterialPlanQuery, ProductionListQuery } from './types';

const idOf = (req: Request) => req.params['id'] as string;

export const getProductions = async (req: Request, res: Response): Promise<void> => {
  try {
    const { page, limit } = parsePagination(req.query as Record<string, unknown>);
    const { rows, count } = await getProductionsService(req.user!, req.query as ProductionListQuery, page, limit);
    sendPaginated(res, rows, count, { page, limit }, 'Berhasil mengambil produksi');
  } catch (err) {
    handleError(err, res);
  }
};

export const getMaterialPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getMaterialPlanService(req.user!, req.query as MaterialPlanQuery), 'Berhasil menghitung bahan');
  } catch (err) {
    handleError(err, res);
  }
};

export const getProduction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getProductionService(idOf(req), req.user!), 'Berhasil mengambil produksi');
  } catch (err) {
    handleError(err, res);
  }
};

export const startProduction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendCreated(res, await startProductionService(req.body, req.user!), 'Produksi dimulai');
  } catch (err) {
    handleError(err, res);
  }
};

export const finishProduction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await finishProductionService(idOf(req), req.body, req.user!), 'Produksi selesai');
  } catch (err) {
    handleError(err, res);
  }
};

export const cancelProduction = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await cancelProductionService(idOf(req), req.body, req.user!), 'Produksi dibatalkan');
  } catch (err) {
    handleError(err, res);
  }
};
