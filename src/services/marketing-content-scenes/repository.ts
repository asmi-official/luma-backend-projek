import { Transaction } from 'sequelize';
import MarketingContentScene, { MarketingContentSceneCreationAttributes } from './model';

export const findScenesByContent = async (content_id: string, t?: Transaction) => {
  return MarketingContentScene.findAll({ where: { content_id }, order: [['position', 'ASC']], transaction: t });
};

export const findSceneById = async (id: string, t?: Transaction) => {
  return MarketingContentScene.findByPk(id, { transaction: t });
};

export const createScenes = async (rows: MarketingContentSceneCreationAttributes[], t?: Transaction) => {
  if (rows.length === 0) return [];
  return MarketingContentScene.bulkCreate(rows, { transaction: t });
};

export const updateScene = async (id: string, data: Partial<MarketingContentSceneCreationAttributes>, t?: Transaction) => {
  return MarketingContentScene.update(data, { where: { id }, transaction: t });
};

// rencana adegan dibuang (konten dibuat ulang dari awal); file klipnya dihapus pemanggil
export const deleteScenesByContent = async (content_id: string, t?: Transaction) => {
  return MarketingContentScene.destroy({ where: { content_id }, transaction: t });
};
