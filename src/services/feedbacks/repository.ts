import { Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import Feedback, { FeedbackCreationAttributes, FeedbackStatus, FEEDBACK_STATUSES } from './model';
import FeedbackStatusHistory from '../feedback-status-histories/model';
import FeedbackResponse from '../feedback-responses/model';

// riwayat status & tanggapan hanya dimuat di detail — list cukup data laporannya
const detailRelations = [
  {
    model: FeedbackStatusHistory,
    as: 'histories',
    attributes: ['id', 'status', 'note', 'created_by', 'created_at'],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
  },
  {
    model: FeedbackResponse,
    as: 'responses',
    attributes: ['id', 'author_name', 'message', 'created_at'],
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
  },
];

export const createFeedback = async (data: FeedbackCreationAttributes, t?: Transaction) => {
  return Feedback.create(data, { transaction: t });
};

export const findAllFeedbacks = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Feedback.findAndCountAll({
    where,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

export const findFeedbackById = async (id: string, t?: Transaction) => {
  return Feedback.findByPk(id, { include: detailRelations, transaction: t });
};

// ringkasan untuk kartu status di halaman Bantuan & Masukan: jumlah laporan per status
export const countFeedbackSummary = async (
  where: WhereOptions,
  t?: Transaction
): Promise<Record<`count_${FeedbackStatus}`, number>> => {
  const rows = (await Feedback.findAll({
    where,
    attributes: ['status', [fn('COUNT', col('id')), 'total']],
    group: ['status'],
    raw: true,
    transaction: t,
  })) as unknown as { status: FeedbackStatus; total: string }[];

  // semua status selalu ada di response (0 kalau belum ada laporannya)
  const summary = Object.fromEntries(FEEDBACK_STATUSES.map((status) => [`count_${status}`, 0])) as Record<
    `count_${FeedbackStatus}`,
    number
  >;
  for (const row of rows) summary[`count_${row.status}`] = Number(row.total);

  return summary;
};
