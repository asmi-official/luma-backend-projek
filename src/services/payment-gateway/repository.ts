import { Transaction } from 'sequelize';
import PaymentGateway, {
  GatewayEnvironment,
  PaymentGatewayCreationAttributes,
  PaymentGatewayProvider,
} from './model';

export const createPaymentGateway = async (
  data: PaymentGatewayCreationAttributes,
  t?: Transaction
) => {
  return PaymentGateway.create(data, { transaction: t });
};

/** Paling banyak dua: Sandbox dan Production */
export const findPaymentGatewaysByOwner = async (
  owner_id: string,
  provider: PaymentGatewayProvider,
  t?: Transaction
) => {
  return PaymentGateway.findAll({ where: { owner_id, provider }, transaction: t });
};

/** Yang dipakai untuk pembayaran baru */
export const findActivePaymentGateway = async (
  owner_id: string,
  provider: PaymentGatewayProvider,
  t?: Transaction
) => {
  return PaymentGateway.findOne({ where: { owner_id, provider, is_active: true }, transaction: t });
};

export const findPaymentGatewayByEnvironment = async (
  owner_id: string,
  provider: PaymentGatewayProvider,
  environment: GatewayEnvironment,
  t?: Transaction
) => {
  return PaymentGateway.findOne({ where: { owner_id, provider, environment }, transaction: t });
};

export const findPaymentGatewayById = async (id: string, t?: Transaction) => {
  return PaymentGateway.findByPk(id, { transaction: t });
};

// ambil banyak gateway sekaligus (1 query IN), dipakai listing payment-methods
export const findPaymentGatewaysByIds = async (ids: string[], t?: Transaction) => {
  if (ids.length === 0) return [];

  return PaymentGateway.findAll({ where: { id: ids }, transaction: t });
};

export const updatePaymentGateway = async (
  id: string,
  data: Partial<PaymentGatewayCreationAttributes>,
  t?: Transaction
) => {
  return PaymentGateway.update(data, { where: { id }, transaction: t });
};

// soft delete: deleted_by diisi dulu karena destroy() hanya mengisi deleted_at
export const deletePaymentGateway = async (id: string, deleted_by: string, t?: Transaction) => {
  await PaymentGateway.update({ deleted_by, is_active: false }, { where: { id }, transaction: t });

  return PaymentGateway.destroy({ where: { id }, transaction: t });
};
