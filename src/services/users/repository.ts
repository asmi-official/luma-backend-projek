import { Transaction } from 'sequelize';
import User, { UserCreationAttributes } from './model';

export const findUserByEmail = async (email: string, t?: Transaction) => {
  return User.findOne({ where: { email }, transaction: t });
};

export const findUserByUsername = async (username: string, t?: Transaction) => {
  return User.findOne({ where: { username }, transaction: t });
};

export const findUserByPhone = async (phone: string, t?: Transaction) => {
  return User.findOne({ where: { phone }, transaction: t });
};

export const findUserById = async (id: string, t?: Transaction) => {
  return User.findByPk(id, {
    attributes: { exclude: ['password'] },
    transaction: t,
  });
};

export const findUsersByIds = async (ids: string[], t?: Transaction) => {
  return User.findAll({ where: { id: ids }, attributes: { exclude: ['password'] }, transaction: t });
};

// pengelola cabang: user dengan type_user = 'pengelola_cabang' yang
// company_id-nya menunjuk ke cabang tersebut. 1 cabang = 1 pengelola
export const findCabangManager = async (company_id: string, t?: Transaction) => {
  return User.findOne({
    where: { company_id, type_user: 'pengelola_cabang' },
    attributes: { exclude: ['password'] },
    transaction: t,
  });
};

/** Permintaan lain untuk user yang sama menunggu sampai transaksi ini selesai */
export const lockUser = async (id: string, t: Transaction) => {
  await User.findByPk(id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });
};

export const createUser = async (data: UserCreationAttributes, t?: Transaction) => {
  return User.create(data, { transaction: t });
};

export const updateUser = async (id: string, data: Partial<UserCreationAttributes>, t?: Transaction) => {
  const changes = data.password ? { ...data, password_changed_at: new Date() } : data;
  return User.update(changes, { where: { id }, transaction: t });
};

export const deleteUser = async (id: string, t?: Transaction) => {
  return User.destroy({ where: { id }, transaction: t });
};
