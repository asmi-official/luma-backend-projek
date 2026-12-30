import { Op, type Transaction, type WhereOptions } from 'sequelize';
import Company, { type CompanyCreationAttributes } from '../company/model';
import { invalid } from '../../utils/app-error';

// Company biasa hanya membaca cabang, jadi supplier selalu lewat scope ini
const suppliers = () => Company.scope('supplier');

export const createSupplier = async (data: CompanyCreationAttributes, t: Transaction) =>
  Company.create({ ...data, company_type: 'supplier' }, { transaction: t });

export const findSuppliers = async (where: WhereOptions, page: number, limit: number, t: Transaction) =>
  suppliers().findAndCountAll({
    where,
    order: [['company_name', 'ASC'], ['id', 'ASC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });

export const findSupplierById = async (id: string, t: Transaction) => suppliers().findByPk(id, { transaction: t });

/** Data supplier yang disalin ke promo dan kesepakatan. Hanya supplier aktif milik cabang itu */
export const findBranchSupplier = async (supplier_id: string, company_id: string, t: Transaction) => {
  const supplier = await findSupplierById(supplier_id, t);
  if (!supplier || supplier.header_id !== company_id) throw invalid('supplier_id', 'Supplier ini tidak ada di cabang ini');
  if (!supplier.active) throw invalid('supplier_id', 'Supplier ini nonaktif. Aktifkan dulu di Data Supplier');
  return { supplier_id, supplier_name: supplier.company_name, supplier_contact: supplier.contact_name!, supplier_phone: supplier.phone! };
};

export const findSupplierByName = async (branch_id: string, name: string, t: Transaction) =>
  suppliers().findOne({
    where: { header_id: branch_id, company_name: { [Op.iLike]: name.replace(/[\\%_]/g, '\\$&') } },
    transaction: t,
  });

export const updateSupplier = async (id: string, data: Partial<CompanyCreationAttributes>, t: Transaction) =>
  suppliers().update(data, { where: { id }, transaction: t });

export const deleteSupplier = async (id: string, deleted_by: string, t: Transaction): Promise<void> => {
  await updateSupplier(id, { deleted_by }, t);
  await suppliers().destroy({ where: { id }, transaction: t });
};
