import { Transaction, WhereOptions, OrderItem, Op } from 'sequelize';
import { findFlexParamsByIds } from '../flex-params/repository';
import PaymentMethod, { PaymentMethodCreationAttributes } from './model';

export const createPaymentMethod = async (
  data: PaymentMethodCreationAttributes,
  t?: Transaction
) => {
  return PaymentMethod.create(data, { transaction: t });
};

export const findAllPaymentMethods = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return PaymentMethod.findAndCountAll({
    where,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

export const findPaymentMethodById = async (id: string, t?: Transaction) => {
  return PaymentMethod.findByPk(id, { transaction: t });
};

// 1 owner hanya boleh punya 1 baris per jenis metode (Tunai / QRIS / Virtual Account)
export const findDuplicatePaymentMethod = async (
  owner_id: string,
  key_payment_param_id: string,
  t?: Transaction,
  excludeId?: string
) => {
  return PaymentMethod.findOne({
    where: {
      owner_id,
      key_payment_param_id,
      ...(excludeId && { id: { [Op.ne]: excludeId } }),
    },
    transaction: t,
  });
};

export const updatePaymentMethod = async (
  id: string,
  data: Partial<PaymentMethodCreationAttributes>,
  t?: Transaction
) => {
  return PaymentMethod.update(data, { where: { id }, transaction: t });
};

/** Metode yang lewat gateway ikut pindah saat owner mengganti gateway yang dipakai */
export const replacePaymentGateway = async (owner_id: string, payment_gateway_id: string, t: Transaction) =>
  PaymentMethod.update(
    { payment_gateway_id },
    { where: { owner_id, payment_gateway_id: { [Op.ne]: null } }, transaction: t }
  );

export const deletePaymentMethod = async (
  id: string,
  deleted_by: string,
  t?: Transaction
) => {
  await PaymentMethod.update(
    { deleted_by },
    { where: { id }, transaction: t }
  );

  return PaymentMethod.destroy({ where: { id }, transaction: t });
};

/** Jenis metode (flex_params) yang sedang aktif milik satu owner */
export const findActivePaymentMethodParams = async (owner_id: string, t?: Transaction) => {
  const rows = await PaymentMethod.findAll({
    where: { owner_id, active: true },
    attributes: ['key_payment_param_id'],
    transaction: t,
  });
  return findFlexParamsByIds(rows.flatMap((row) => row.key_payment_param_id ?? []), t);
};
