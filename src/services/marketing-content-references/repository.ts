import { Transaction } from 'sequelize';
import MarketingContentReference, { MarketingContentReferenceCreationAttributes } from './model';

export const createContentReferences = async (rows: MarketingContentReferenceCreationAttributes[], t?: Transaction) => {
  if (rows.length === 0) return [];
  return MarketingContentReference.bulkCreate(rows, { transaction: t });
};

// aset yang masih dipakai konten sebagai referensi: file-nya tidak dihapus dari disk saat aset dihapus
export const countReferencesByAsset = async (asset_id: string, t?: Transaction) => {
  return MarketingContentReference.count({ where: { asset_id }, transaction: t });
};
