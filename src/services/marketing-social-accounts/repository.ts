import { Op, Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import MarketingSocialAccount, { MarketingSocialAccountAttributes, MarketingSocialAccountCreationAttributes } from './model';
import FlexParam from '../flex-params/model';

// kolom platform yang ikut di response — cukup untuk nama, ikon, dan warnanya
const includePlatform = [
  {
    model: FlexParam,
    as: 'platform',
    attributes: ['id', 'value_param', 'description', 'icon', 'color_icon', 'color_bg_icon', 'photo_url'],
    required: false,
  },
];

export const createSocialAccount = async (data: MarketingSocialAccountCreationAttributes, t?: Transaction) => {
  return MarketingSocialAccount.create(data, { transaction: t });
};

export const findAllSocialAccounts = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return MarketingSocialAccount.findAndCountAll({
    where,
    include: includePlatform,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    distinct: true,
    transaction: t,
  });
};

// tanpa token (defaultScope): aman untuk response
export const findSocialAccountById = async (id: string, t?: Transaction) => {
  return MarketingSocialAccount.findByPk(id, { include: includePlatform, transaction: t });
};

// id akun (dari daftar ini) yang punya refresh token; hanya id yang dibaca, token-nya tidak ikut
export const findIdsWithRefreshToken = async (ids: string[], t?: Transaction) => {
  if (ids.length === 0) return new Set<string>();
  const rows = await MarketingSocialAccount.unscoped().findAll({
    attributes: ['id'],
    where: { id: { [Op.in]: ids }, refresh_token: { [Op.ne]: null } },
    transaction: t,
  });
  return new Set(rows.map((row) => row.id));
};

// dengan token terenkripsi: hanya untuk tes koneksi, refresh, dan posting — jangan dikirim ke client
export const findSocialAccountWithTokens = async (id: string, t?: Transaction) => {
  return MarketingSocialAccount.scope('withTokens').findByPk(id, {
    include: includePlatform,
    transaction: t,
    // FOR UPDATE OF tabel ini saja: postgres menolak FOR UPDATE di sisi nullable LEFT JOIN (platform)
    lock: t ? { level: t.LOCK.UPDATE, of: MarketingSocialAccount } : undefined,
  });
};

// akun yang sama di platform yang sama (belum dihapus) milik cabang ini, kecuali id tertentu (untuk update)
export const findDuplicateSocialAccount = async (
  company_id: string | null,
  platform_id: string,
  external_id: string,
  excludeId: string | null,
  t?: Transaction
) => {
  return MarketingSocialAccount.findOne({
    where: {
      company_id,
      platform_id,
      external_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
    },
    transaction: t,
  });
};

export const updateSocialAccount = async (
  id: string,
  data: Partial<MarketingSocialAccountAttributes>,
  t?: Transaction
) => {
  return MarketingSocialAccount.update(data, { where: { id }, transaction: t });
};

export const deleteSocialAccount = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingSocialAccount.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingSocialAccount.destroy({ where: { id }, transaction: t });
};

// ringkasan per platform & jumlah akun yang perlu dihubungkan ulang, untuk kartu di atas tabel
export const countSocialAccountSummary = async (where: WhereOptions, t?: Transaction) => {
  const [byPlatform, needsAttention] = await Promise.all([
    MarketingSocialAccount.findAll({
      attributes: ['platform_id', [fn('COUNT', col('id')), 'total']],
      where,
      group: ['platform_id'],
      raw: true,
      transaction: t,
    }) as unknown as Promise<{ platform_id: string; total: string }[]>,
    MarketingSocialAccount.count({ where: { ...where, status: { [Op.ne]: 'connected' } }, transaction: t }),
  ]);

  return {
    count_by_platform: Object.fromEntries(byPlatform.map((row) => [row.platform_id, Number(row.total)])),
    count_needs_attention: needsAttention,
  };
};

// akun ber-token yang masa berlakunya habis sebelum `before` (termasuk yang sudah lewat), untuk worker auto-refresh
export const findSocialAccountsExpiringBefore = async (before: Date, t?: Transaction) => {
  return MarketingSocialAccount.findAll({
    where: {
      access_token: { [Op.ne]: null },
      token_expires_at: { [Op.ne]: null, [Op.lte]: before },
    },
    attributes: ['id', 'token_expires_at', 'platform_id'],
    include: includePlatform,
    transaction: t,
  });
};

// akun yang boleh dipakai posting otomatis: aktif, mode api, dan terhubung.
// akun is_active = false selalu diabaikan di sini
export const findPostableSocialAccounts = async (owner_id: string, platform_id?: string, t?: Transaction) => {
  return MarketingSocialAccount.findAll({
    where: {
      owner_id,
      is_active: true,
      publish_mode: 'api',
      status: 'connected',
      ...(platform_id && { platform_id }),
    },
    include: includePlatform,
    order: [['created_at', 'ASC']],
    transaction: t,
  });
};

// platform sosial media aktif (flex_params type SOCIAL_PLATFORMS), urut sesuai urutan dibuat
export const findSocialPlatforms = async (t?: Transaction) => {
  return FlexParam.findAll({
    where: { type_param: 'SOCIAL_PLATFORMS', active: true },
    attributes: ['id', 'value_param', 'description', 'icon', 'color_icon', 'color_bg_icon', 'photo_url'],
    order: [['created_at', 'ASC']],
    transaction: t,
  });
};
