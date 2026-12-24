import { Op, Transaction } from 'sequelize';
import PasswordReset, { PasswordResetCreationAttributes } from './model';

/** Kode yang dikirim sejak `since`, terbaru di depan */
export const findRecentCodes = (user_id: string, since: Date, t: Transaction) =>
  PasswordReset.findAll({ where: { user_id, created_at: { [Op.gte]: since } }, order: [['created_at', 'DESC']], transaction: t });

export const findLatestCode = (user_id: string) =>
  PasswordReset.findOne({ where: { user_id }, order: [['created_at', 'DESC']] });

export const createCode = (data: PasswordResetCreationAttributes, t: Transaction) => PasswordReset.create(data, { transaction: t });

export const deleteCode = (id: string) => PasswordReset.destroy({ where: { id } });

export const deleteCodesBefore = (user_id: string, before: Date, t: Transaction) =>
  PasswordReset.destroy({ where: { user_id, created_at: { [Op.lt]: before } }, transaction: t });

/** Sekaligus mengunci kodenya selama transaksi. 0 = kodenya sudah dipakai permintaan lain */
export const deleteUserCodes = (user_id: string, t: Transaction) => PasswordReset.destroy({ where: { user_id }, transaction: t });

/**
 * Jatah tebakan diambil sebelum kodenya dibandingkan, dalam satu query, supaya tebakan yang dikirim bersamaan tidak
 * bisa melewati batas.
 */
export const claimAttempt = async (id: string, max: number): Promise<boolean> => {
  const [updated] = await PasswordReset.update(
    { attempts: PasswordReset.sequelize!.literal('attempts + 1') as unknown as number },
    { where: { id, attempts: { [Op.lt]: max } } }
  );
  return updated > 0;
};

export const releaseAttempt = (id: string) => PasswordReset.decrement('attempts', { where: { id } });
