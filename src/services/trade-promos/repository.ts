import { literal, Op, QueryTypes, type OrderItem, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import TradePromo, { type TradePromoAttributes, type TradePromoCreationAttributes } from './model';
import type { PromoStage } from './validation';

const NEWEST: OrderItem[] = [['created_at', 'DESC'], ['id', 'DESC']];
const COMPANY = { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone'], paranoid: false };

export const createTradePromo = async (data: TradePromoCreationAttributes, t: Transaction) => TradePromo.create(data, { transaction: t });

export const updateTradePromo = async (id: string, data: Partial<TradePromoAttributes>, t?: Transaction) => TradePromo.update(data, { where: { id }, transaction: t });

export const findTradePromo = async (where: WhereOptions, t?: Transaction) => TradePromo.findOne({ where, include: [COMPANY], transaction: t });

/** Dikunci saat dipakai, supaya dua SO yang dibuat bersamaan tidak memakai sisa limit yang sama */
export const lockTradePromo = async (id: string, t: Transaction) => TradePromo.findByPk(id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });

const STAGES: Record<PromoStage, (today: string) => WhereOptions> = {
  running: (today) => ({ status: 'active', ends_on: { [Op.gte]: today } }),
  waiting: () => ({ status: ['draft', 'waiting_owner', 'proposed', 'revising'] }),
  history: (today) => ({ [Op.or]: [{ status: ['stopped', 'cancelled'] }, { status: 'active', ends_on: { [Op.lt]: today } }] }),
};

export const findAllTradePromos = async (scope: WhereOptions, stage: PromoStage | undefined, today: string, page: number, limit: number, t: Transaction) => {
  const where = { [Op.and]: [scope, stage ? STAGES[stage](today) : {}] };
  const [rows, count] = [
    await TradePromo.findAll({ where, include: [COMPANY], order: NEWEST, limit, offset: (page - 1) * limit, transaction: t }),
    await TradePromo.count({ where, transaction: t }),
  ];
  return { rows, count };
};

export const searchPromos = (keyword: string): WhereOptions => {
  const like = { [Op.iLike]: `%${keyword.replace(/[\\%_]/g, '\\$&')}%` };
  return { [Op.or]: [{ promo_no: like }, { name: like }, { supplier_name: like }] };
};

/** Promo resmi yang berlaku di satu tanggal, untuk form Sales Order dan toko online. Dikunci kalau limitnya akan dipakai */
export const findUsablePromos = async (company_id: string | string[], today: string, t: Transaction, lock = false) =>
  TradePromo.findAll({ where: { company_id, status: 'active', starts_on: { [Op.lte]: today }, ends_on: { [Op.gte]: today } }, order: [['ends_on', 'ASC'], ['id', 'ASC']], transaction: t, ...(lock && { lock: t.LOCK.UPDATE }) });

export const supplierHasPromo = async (supplier_id: string, t: Transaction): Promise<boolean> =>
  (await TradePromo.findOne({ where: { supplier_id }, attributes: ['id'], transaction: t })) !== null;

export type PromoUsed = { orders: number; amount: number; quantity: number };

// yang ditolak, batal, atau belum dibayar sampai lewat batas waktunya mengembalikan jatahnya; bukti transfer yang belum dicek tetap menahannya
const COUNTED = `o.status NOT IN ('rejected', 'cancelled') AND NOT (o.status = 'confirmed' AND u.held_until IS NOT NULL AND u.held_until <= now()
  AND (o.transfer_proof_url IS NULL OR o.transfer_reject_reason IS NOT NULL))`;

/** Limit yang sudah terpakai */
export const sumUsed = async (promo_ids: string[], t?: Transaction): Promise<(id: string) => PromoUsed> => {
  const rows = promo_ids.length
    ? await sequelize.query<{ trade_promo_id: string; orders: number; amount: string; quantity: string }>(
        `SELECT u.trade_promo_id, COUNT(*)::int AS orders, SUM(u.covered_amount) AS amount, SUM(u.covered_quantity) AS quantity
         FROM trade_promo_usages u JOIN sales_orders o ON o.id = u.sales_order_id AND ${COUNTED}
         WHERE u.trade_promo_id IN (:promo_ids) GROUP BY 1`,
        { replacements: { promo_ids }, type: QueryTypes.SELECT, transaction: t }
      )
    : [];
  const used = new Map(rows.map(({ trade_promo_id, orders, amount, quantity }) => [trade_promo_id, { orders, amount: Number(amount), quantity: Number(quantity) }]));
  return (id) => used.get(id) ?? { orders: 0, amount: 0, quantity: 0 };
};

/** Pembeli toko online dikenali dari akunnya, customer yang dibuatkan admin dari nomor WhatsApp-nya */
export type PromoBuyer = { buyer_id: string | null; phone: string };

/** Yang sudah didapat satu customer dari tiap promo, baik lewat toko online maupun Buat SO */
export const sumGivenTo = async ({ buyer_id, phone }: PromoBuyer, promo_ids: string[], t: Transaction): Promise<(id: string) => number> => {
  const rows = promo_ids.length
    ? await sequelize.query<{ trade_promo_id: string; given: string }>(
        `SELECT u.trade_promo_id, SUM(u.given_amount + u.given_quantity) AS given
         FROM trade_promo_usages u JOIN sales_orders o ON o.id = u.sales_order_id AND ${COUNTED}
         LEFT JOIN users b ON b.id = o.buyer_id
         WHERE u.trade_promo_id IN (:promo_ids) AND (o.buyer_id = :buyer_id OR o.contact_phone = :phone OR b.phone = :phone) GROUP BY 1`,
        { replacements: { promo_ids, buyer_id, phone }, type: QueryTypes.SELECT, transaction: t }
      )
    : [];
  const given = new Map(rows.map((row) => [row.trade_promo_id, Number(row.given)]));
  return (id) => given.get(id) ?? 0;
};

const sendable = `funded_by = 'supplier' AND status IN ('active', 'stopped')`;

/** Ditandai sebelum dikirim, jadi laporan mingguannya paling banyak sekali per hari Senin walau servernya dimulai ulang */
export const claimWeeklyReports = async (today: string, weekAgo: Date): Promise<string[]> => {
  const [, rows] = await TradePromo.update(
    { last_reported_on: today },
    {
      where: {
        [Op.and]: [
          literal(sendable),
          { [Op.or]: [{ last_reported_on: null }, { last_reported_on: { [Op.lt]: today } }] },
          literal(`EXISTS (SELECT 1 FROM trade_promo_usages u WHERE u.trade_promo_id = "TradePromo"."id" AND u.created_at >= ${sequelize.escape(weekAgo.toISOString())})`),
        ],
      },
      returning: true,
    }
  );
  return rows.map(({ id }) => id);
};
