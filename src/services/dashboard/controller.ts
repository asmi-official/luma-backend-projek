import type { Request, Response } from 'express';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { parsePagination, sendPaginated, sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import { getInsightService } from './insight';
import { getSupplyDashboardService } from './supply';
import { getDashboardActivitiesService, getDashboardProductService, getDashboardService, getProductRankingService } from './service';

/** Semua endpoint Dashboard hanya membaca, dalam satu transaksi */
const read =
  (send: (req: Request, res: Response, t: Transaction) => Promise<void>) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      await sequelize.transaction((t) => send(req, res, t));
    } catch (err) {
      handleError(err, res);
    }
  };

export const getDashboard = read(async (req, res, t) => {
  sendSuccess(res, await getDashboardService(req.query, req.user!, t), 'Dashboard berhasil diambil');
});

export const getInsight = read(async (req, res, t) => {
  sendSuccess(res, await getInsightService(req.query, req.user!, t), 'Insight berhasil diambil');
});

export const getProductRanking = read(async (req, res, t) => {
  const pagination = parsePagination(req.query);
  const { rows, count, categories } = await getProductRankingService(req.query, pagination, req.user!, t);
  sendPaginated(res, rows, count, pagination, 'Produk terlaris berhasil diambil', { categories });
});

export const getDashboardProduct = read(async (req, res, t) => {
  sendSuccess(res, await getDashboardProductService(String(req.params.id), req.query, req.user!, t), 'Penjualan produk berhasil diambil');
});

export const getDashboardActivities = read(async (req, res, t) => {
  const pagination = parsePagination(req.query);
  const { rows, count } = await getDashboardActivitiesService(req.query, pagination, req.user!, t);
  sendPaginated(res, rows, count, pagination, 'Aktivitas berhasil diambil');
});

export const getSupplyDashboard = read(async (req, res, t) => {
  sendSuccess(res, await getSupplyDashboardService(req.query, req.user!, t), 'Dashboard Supply Chain berhasil diambil');
});
