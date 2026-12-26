import { Op, Transaction, WhereOptions, OrderItem } from 'sequelize';
import MarketingSchedule, { MarketingScheduleCreationAttributes } from './model';
import MarketingScheduleAccount from '../marketing-schedule-accounts/model';
import MarketingScheduleReference from '../marketing-schedule-references/model';
import MarketingSocialAccount from '../marketing-social-accounts/model';
import MarketingAsset from '../marketing-assets/model';
import MarketingBrief from '../marketing-briefs/model';
import FlexParam from '../flex-params/model';
import McpConnection from '../mcp-connections/model';

// brief, kategori, akun yang boleh tayang (beserta platformnya) & referensi ikut di response.
// separate: daftar akun & referensi diambil dengan query sendiri supaya limit/offset tidak terpotong
const includeDetail = [
  {
    model: MarketingBrief,
    as: 'brief',
    attributes: ['id', 'brand_name', 'brand_colors', 'is_active'],
    required: false,
    paranoid: false,
  },
  { model: FlexParam, as: 'category', attributes: ['id', 'value_param', 'description'], required: false, paranoid: false },
  // AI yang sudah diputuskan tidak ikut: kontennya dibuat AI Luma
  { model: McpConnection, as: 'maker', attributes: ['id', 'name'], required: false },
  {
    model: MarketingScheduleAccount,
    as: 'accounts',
    required: false,
    separate: true,
    order: [['created_at', 'ASC']] as OrderItem[],
    include: [
      {
        model: MarketingSocialAccount,
        as: 'account',
        attributes: ['id', 'account_name', 'username', 'avatar_url', 'platform_id', 'publish_mode', 'status', 'is_active'],
        required: false,
        paranoid: false,
        include: [
          { model: FlexParam, as: 'platform', attributes: ['id', 'value_param', 'icon', 'color_icon', 'color_bg_icon', 'photo_url'], required: false },
        ],
      },
    ],
  },
  {
    model: MarketingScheduleReference,
    as: 'references',
    required: false,
    separate: true,
    order: [['position', 'ASC']] as OrderItem[],
    include: [
      {
        model: MarketingAsset,
        as: 'asset',
        attributes: ['id', 'name', 'media_type', 'file_url', 'thumbnail_url'],
        required: false,
        paranoid: false,
      },
    ],
  },
];

export const createSchedule = async (data: MarketingScheduleCreationAttributes, t?: Transaction) => {
  return MarketingSchedule.create(data, { transaction: t });
};

export const findAllSchedules = async (where: WhereOptions, order: OrderItem[], page: number, limit: number, t?: Transaction) => {
  return MarketingSchedule.findAndCountAll({
    where,
    include: includeDetail,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

export const findScheduleById = async (id: string, t?: Transaction) => {
  return MarketingSchedule.findByPk(id, { include: includeDetail, transaction: t });
};

// jadwal yang mungkin punya tayang di rentang ini: aktif, sudah mulai, belum selesai
export const findRunnableSchedules = async (untilDate: string, todayDate: string, t?: Transaction) => {
  return MarketingSchedule.findAll({
    where: {
      is_active: true,
      start_date: { [Op.lte]: untilDate },
      [Op.or]: [{ end_date: null }, { end_date: { [Op.gte]: todayDate } }],
    },
    include: includeDetail,
    transaction: t,
  });
};

export const updateSchedule = async (id: string, data: Partial<MarketingScheduleCreationAttributes>, t?: Transaction) => {
  return MarketingSchedule.update(data, { where: { id }, transaction: t });
};

export const deleteSchedule = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingSchedule.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingSchedule.destroy({ where: { id }, transaction: t });
};

// akun & referensi jadwal ditulis ulang utuh setiap kali disimpan
export const replaceScheduleAccounts = async (schedule_id: string, accountIds: string[], created_by: string, t?: Transaction) => {
  await MarketingScheduleAccount.destroy({ where: { schedule_id }, transaction: t });
  if (accountIds.length === 0) return;
  await MarketingScheduleAccount.bulkCreate(
    accountIds.map((social_account_id) => ({ schedule_id, social_account_id, created_by })),
    { transaction: t }
  );
};

export const replaceScheduleReferences = async (schedule_id: string, assetIds: string[], created_by: string, t?: Transaction) => {
  await MarketingScheduleReference.destroy({ where: { schedule_id }, transaction: t });
  if (assetIds.length === 0) return;
  await MarketingScheduleReference.bulkCreate(
    assetIds.map((asset_id, position) => ({ schedule_id, asset_id, position, created_by })),
    { transaction: t }
  );
};
