import { Transaction } from 'sequelize';
import MarketingBriefAsset, { MarketingBriefAssetCreationAttributes } from './model';

export const createBriefAsset = async (data: MarketingBriefAssetCreationAttributes, t?: Transaction) => {
  return MarketingBriefAsset.create(data, { transaction: t });
};

export const findBriefAssetById = async (id: string, t?: Transaction) => {
  return MarketingBriefAsset.findByPk(id, { transaction: t });
};

export const findAssetsByBriefId = async (brief_id: string, t?: Transaction) => {
  return MarketingBriefAsset.findAll({
    where: { brief_id },
    order: [
      ['position', 'ASC'],
      ['created_at', 'ASC'],
    ],
    transaction: t,
  });
};

// urutan berikutnya untuk aset baru: ditaruh paling belakang
export const findNextAssetPosition = async (brief_id: string, t?: Transaction) => {
  const last = (await MarketingBriefAsset.max('position', { where: { brief_id }, transaction: t })) as number | null;
  return last === null ? 0 : last + 1;
};

export const updateBriefAsset = async (
  id: string,
  data: Partial<MarketingBriefAssetCreationAttributes>,
  t?: Transaction
) => {
  return MarketingBriefAsset.update(data, { where: { id }, transaction: t });
};

export const deleteBriefAsset = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingBriefAsset.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingBriefAsset.destroy({ where: { id }, transaction: t });
};
