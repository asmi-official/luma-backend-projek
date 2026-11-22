import { Transaction } from 'sequelize';
import PurchaseItem, { PurchaseItemCreationAttributes } from './model';

export const bulkCreatePurchaseItems = async (
  data: PurchaseItemCreationAttributes[],
  t?: Transaction
) => {
  if (data.length === 0) return [];

  return PurchaseItem.bulkCreate(data, { transaction: t });
};

export const findItemsByPurchaseId = async (purchase_id: string, t?: Transaction) => {
  return PurchaseItem.findAll({
    where: { purchase_id },
    order: [['created_at', 'ASC']],
    transaction: t,
  });
};

// item untuk banyak dokumen sekaligus (1 query IN, bukan N+1),
// dipakai saat listing supaya tiap dokumen bisa membawa rinciannya
export const findItemsByPurchaseIds = async (purchase_ids: string[], t?: Transaction) => {
  if (purchase_ids.length === 0) return [];

  return PurchaseItem.findAll({
    where: { purchase_id: purchase_ids },
    order: [['created_at', 'ASC']],
    transaction: t,
  });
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
