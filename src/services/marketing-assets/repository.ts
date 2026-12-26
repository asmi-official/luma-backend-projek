import { Transaction, WhereOptions } from 'sequelize';
import MarketingAsset, { MarketingAssetCreationAttributes } from './model';

export const createAsset = async (data: MarketingAssetCreationAttributes, t?: Transaction) => {
  return MarketingAsset.create(data, { transaction: t });
};

export const findAllAssets = async (where: WhereOptions, page: number, limit: number, t?: Transaction) => {
  return MarketingAsset.findAndCountAll({
    where,
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

export const findAssetById = async (id: string, t?: Transaction) => {
  return MarketingAsset.findByPk(id, { transaction: t });
};

// aset milik satu cabang dari daftar id (urutan mengikuti daftar dibuat oleh pemanggil)
export const findAssetsByIds = async (ids: string[], company_id: string | null, t?: Transaction) => {
  if (ids.length === 0) return [];
  return MarketingAsset.findAll({ where: { id: ids, company_id }, transaction: t });
};

export const countAssetsInFolder = async (folder_id: string, t?: Transaction) => {
  return MarketingAsset.count({ where: { folder_id }, transaction: t });
};

export const updateAsset = async (id: string, data: Partial<MarketingAssetCreationAttributes>, t?: Transaction) => {
  return MarketingAsset.update(data, { where: { id }, transaction: t });
};

export const deleteAsset = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingAsset.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingAsset.destroy({ where: { id }, transaction: t });
};
