import { Op, Transaction, fn, col, literal, where as sqlWhere } from 'sequelize';
import MarketingAssetFolder, { MarketingAssetFolderCreationAttributes } from './model';

export const createAssetFolder = async (data: MarketingAssetFolderCreationAttributes, t?: Transaction) => {
  return MarketingAssetFolder.create(data, { transaction: t });
};

// semua folder bisnis, urut nama, beserta jumlah aset aktif di dalamnya
export const findAssetFoldersByOwner = async (owner_id: string, t?: Transaction) => {
  return MarketingAssetFolder.findAll({
    where: { owner_id },
    attributes: {
      include: [
        [
          literal(
            '(SELECT count(*)::int FROM marketing_assets a WHERE a.folder_id = "MarketingAssetFolder".id AND a.deleted_at IS NULL)'
          ),
          'asset_count',
        ],
      ],
    },
    order: [[fn('lower', col('name')), 'ASC']],
    transaction: t,
  });
};

export const findAssetFolderById = async (id: string, t?: Transaction) => {
  return MarketingAssetFolder.findByPk(id, { transaction: t });
};

// nama folder yang sama (tanpa beda huruf besar/kecil) dalam satu bisnis, kecuali id tertentu (untuk update)
export const findAssetFolderByName = async (name: string, owner_id: string, t?: Transaction, excludeId?: string) => {
  return MarketingAssetFolder.findOne({
    where: {
      owner_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
      [Op.and]: [sqlWhere(fn('lower', col('name')), name.trim().toLowerCase())],
    },
    transaction: t,
  });
};

export const updateAssetFolder = async (id: string, data: Partial<MarketingAssetFolderCreationAttributes>, t?: Transaction) => {
  return MarketingAssetFolder.update(data, { where: { id }, transaction: t });
};

export const deleteAssetFolder = async (id: string, deleted_by: string, t?: Transaction) => {
  await MarketingAssetFolder.update({ deleted_by }, { where: { id }, transaction: t });
  return MarketingAssetFolder.destroy({ where: { id }, transaction: t });
};
