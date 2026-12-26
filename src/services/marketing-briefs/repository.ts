import { Op, Transaction, WhereOptions, OrderItem, fn, col, where as sqlWhere } from 'sequelize';
import MarketingBrief, { MarketingBriefCreationAttributes } from './model';
import MarketingBriefAsset from '../marketing-brief-assets/model';

// aset ikut di response, urut sesuai posisi. separate: aset diambil dengan query sendiri supaya
// limit/offset daftar brief tidak terpotong oleh jumlah aset
const includeAssets = [
  {
    model: MarketingBriefAsset,
    as: 'assets',
    required: false,
    separate: true,
    order: [
      ['position', 'ASC'],
      ['created_at', 'ASC'],
    ] as OrderItem[],
  },
];

export const createBrief = async (data: MarketingBriefCreationAttributes, t?: Transaction) => {
  return MarketingBrief.create(data, { transaction: t });
};

export const findAllBriefs = async (where: WhereOptions, order: OrderItem[], page: number, limit: number, t?: Transaction) => {
  return MarketingBrief.findAndCountAll({
    where,
    include: includeAssets,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findBriefById = async (id: string, t?: Transaction) => {
  return MarketingBrief.findByPk(id, { include: includeAssets, transaction: t });
};

// nama brand yang sama (tanpa beda huruf besar/kecil) dalam satu cabang, kecuali id tertentu (untuk update)
export const findBriefsByIds = (ids: string[]) => MarketingBrief.findAll({ where: { id: ids } });

export const findBriefByName = async (brand_name: string, company_id: string | null, t?: Transaction, excludeId?: string) => {
  return MarketingBrief.findOne({
    where: {
      company_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
      [Op.and]: [sqlWhere(fn('lower', col('brand_name')), brand_name.trim().toLowerCase())],
    },
    transaction: t,
  });
};

export const countBriefSummary = async (where: WhereOptions, t?: Transaction) => {
  const [total, active] = await Promise.all([
    MarketingBrief.count({ where, transaction: t }),
    MarketingBrief.count({ where: { ...where, is_active: true }, transaction: t }),
  ]);
  return { total, active };
};

export const updateBrief = async (id: string, data: Partial<MarketingBriefCreationAttributes>, t?: Transaction) => {
  return MarketingBrief.update(data, { where: { id }, transaction: t });
};

export const deleteBrief = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingBrief.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingBrief.destroy({ where: { id }, transaction: t });
};
