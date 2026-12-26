import { Transaction } from 'sequelize';
import PurchaseItem, { PurchaseItemCreationAttributes } from './model';

export const bulkCreatePurchaseItems = async (
  data: PurchaseItemCreationAttributes[],
  t?: Transaction
) => {
  if (data.length === 0) return [];

  return PurchaseItem.bulkCreate(data, { transaction: t });
};

// dipakai saat update: rincian lama dibuang, lalu ditulis ulang dari input.
// hard delete karena item adalah bagian dari dokumen, bukan data berdiri sendiri
export const deleteItemsByPurchaseId = async (purchase_id: string, t?: Transaction) => {
  return PurchaseItem.destroy({
    where: { purchase_id },
    force: true,
    transaction: t,
  });
};
