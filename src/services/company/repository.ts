import { Transaction, WhereOptions, OrderItem, fn, col } from 'sequelize';
import Company, { CompanyCreationAttributes } from './model';

export const createCompany = async (data: CompanyCreationAttributes, t?: Transaction) => {
  return Company.create(data, { transaction: t });
};

export const findAllCompanies = async (where: WhereOptions, order: OrderItem[], t?: Transaction) => {
  return Company.findAll({
    where,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    transaction: t,
  });
};

export const findCompanyById = async (id: string, t?: Transaction) => {
  return Company.findByPk(id, { transaction: t });
};

export const countOwnedCompanies = async (ids: string[], owner_id: string, t?: Transaction): Promise<number> => {
  return Company.count({ where: { id: ids, owner_id }, transaction: t });
};

export const findCompanyByUserId = async (user_id: string, t?: Transaction) => {
  return Company.findOne({ where: { user_id }, transaction: t });
};

// paranoid: false supaya kode milik company yang sudah di-soft-delete tetap dianggap terpakai,
// mencegah nomor dokumen lama bertabrakan dengan company baru
export const findCompanyByCode = async (company_code: string, t?: Transaction) => {
  return Company.findOne({
    where: { company_code },
    paranoid: false,
    transaction: t,
  });
};

// company pusat milik owner: company_cabang = false.
// dipakai sebagai header_id saat membuat cabang baru
export const findPusatByOwner = async (owner_id: string, t?: Transaction) => {
  return Company.findOne({
    where: { owner_id, company_cabang: false },
    order: [['created_at', 'ASC']],
    transaction: t,
  });
};

// listing cabang (company_cabang = true) milik 1 owner, dengan pagination
export const findAllCabangs = async (
  where: WhereOptions,
  order: OrderItem[],
  page: number,
  limit: number,
  t?: Transaction
) => {
  return Company.findAndCountAll({
    where,
    order: order.length ? order : [['created_at', 'DESC'], ['id', 'DESC']],
    limit,
    offset: (page - 1) * limit,
    transaction: t,
  });
};

// hitung jumlah cabang per status cabang/pusat dalam 1 query
export const countCompaniesByCabang = async (
  where: WhereOptions,
  t?: Transaction
): Promise<{ total_cabang: number; total_pusat: number }> => {
  const rows = (await Company.findAll({
    where,
    attributes: ['company_cabang', [fn('COUNT', col('id')), 'total']],
    group: ['company_cabang'],
    raw: true,
    transaction: t,
  })) as unknown as { company_cabang: boolean; total: string }[];

  let total_cabang = 0;
  let total_pusat = 0;

  for (const row of rows) {
    if (row.company_cabang) total_cabang = Number(row.total);
    else total_pusat = Number(row.total);
  }

  return { total_cabang, total_pusat };
};

export const updateCompany = async (id: string, data: Partial<CompanyCreationAttributes>, t?: Transaction) => {
  return Company.update(data, { where: { id }, transaction: t });
};

export const deleteCompany = async (id: string, t?: Transaction) => {
  return Company.destroy({ where: { id }, transaction: t });
};
