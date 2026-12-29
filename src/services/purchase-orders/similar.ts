import type { Request, Response } from 'express';
import { QueryTypes } from 'sequelize';
import sequelize from '../../databases';
import { sendSuccess } from '../../utils/api-response';
import { handleError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { resolveBranch, resolveOwnerId } from '../access/service';

/** Belanja yang lebih lama dari ini hampir pasti sudah belanja yang lain */
const RECENT_DAYS = 60;
const MAX_NAMES = 100;

type SimilarOrder = { po_no: string; supplier_name: string; status: string; is_paid: boolean; items: string[] };

const parseNames = (value: unknown): string[] =>
  [value].flat().filter((name): name is string => typeof name === 'string' && name.trim() !== '').slice(0, MAX_NAMES).map((name) => name.trim().toLowerCase());

/** PO terbaru di cabang itu yang memuat barang bernama sama, supaya belanjanya tidak dicatat dua kali */
const findSimilarOrders = (company_id: string, names: string[]): Promise<SimilarOrder[]> =>
  sequelize.query<SimilarOrder>(
    `SELECT o.po_no, o.supplier_name, o.status, o.paid_at IS NOT NULL AS is_paid, array_agg(i.name ORDER BY i.name) AS items
     FROM purchase_orders o JOIN purchase_order_items i ON i.purchase_order_id = o.id
     WHERE o.company_id = :company_id AND o.status <> 'cancelled' AND o.created_at > now() - make_interval(days => :days) AND lower(i.name) IN (:names)
     GROUP BY o.id ORDER BY o.created_at DESC LIMIT 3`,
    { replacements: { company_id, names, days: RECENT_DAYS }, type: QueryTypes.SELECT }
  );

const getSimilarOrdersService = async (requester: JwtPayload, query: { company_id?: string; name?: unknown }): Promise<SimilarOrder[]> => {
  const names = parseNames(query.name);
  if (names.length === 0) return [];
  const { id } = await sequelize.transaction(async (t) => resolveBranch(requester, await resolveOwnerId(requester, t), query.company_id, t));
  return findSimilarOrders(id, names);
};

/** Dipasang di Stok Masuk dan Pengeluaran, karena yang mencatat di sana belum tentu punya menu Purchase Order */
export const getSimilarOrders = async (req: Request, res: Response): Promise<void> => {
  try {
    sendSuccess(res, await getSimilarOrdersService(req.user!, req.query), 'Berhasil mengambil PO yang mirip');
  } catch (err) {
    handleError(err, res);
  }
};
