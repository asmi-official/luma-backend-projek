import { Op, type Transaction } from 'sequelize';
import AIChat, { type AIChatCreationAttributes } from './model';
import AIChatMessage, { type AIChatMessageCreationAttributes } from '../ai-chat-messages/model';

/** Obrolan hanya milik user yang membuatnya */
export type ChatOwner = { owner_id: string; user_id: string };

export const findChats = (who: ChatOwner, search: string | undefined, page: number, limit: number) =>
  AIChat.findAndCountAll({
    where: { ...who, ...(search && { title: { [Op.iLike]: `%${search.replace(/[\\%_]/g, '\\$&')}%` } }) },
    attributes: ['id', 'title', 'created_at', 'updated_at'],
    order: [['updated_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
  });

export const findChat = (id: string, who: ChatOwner) => AIChat.findOne({ where: { id, ...who } });

/** Pesan terbaru dulu, sesudah `after` dan sebelum `before` */
export const findChatMessages = (chat_id: string, limit: number, range: { after?: Date | null; before?: Date } = {}) => {
  const { after, before } = range;
  return AIChatMessage.findAll({
    where: {
      chat_id,
      ...((after || before) && { created_at: { ...(after && { [Op.gt]: after }), ...(before && { [Op.lt]: before }) } }),
    },
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
  });
};

export const createChat = (data: AIChatCreationAttributes, t: Transaction) => AIChat.create(data, { transaction: t });

export const createChatMessage = (data: AIChatMessageCreationAttributes, t: Transaction) => AIChatMessage.create(data, { transaction: t });

/** Obrolan yang baru dipakai naik ke atas daftar. 0 = sudah dihapus sementara AI menjawab. */
export const touchChat = async (id: string, updated_by: string, t: Transaction): Promise<number> => {
  const [count] = await AIChat.update({ updated_by, updated_at: new Date() }, { where: { id }, transaction: t });
  return count;
};

/** Hanya bila ringkasannya belum diganti proses lain; urutan di daftar tidak berubah (silent) */
export const saveSummary = (chat: AIChat, summary: string, summarized_until: Date) =>
  AIChat.update(
    { summary, summarized_until },
    { where: { id: chat.id, summarized_until: chat.summarized_until }, silent: true }
  );

export const deleteChat = async (chat: AIChat, deleted_by: string, t: Transaction) => {
  await AIChatMessage.update({ deleted_by }, { where: { chat_id: chat.id }, transaction: t });
  await AIChatMessage.destroy({ where: { chat_id: chat.id }, transaction: t });
  await chat.update({ deleted_by }, { transaction: t });
  await chat.destroy({ transaction: t });
};
