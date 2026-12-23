import { Op, Transaction } from 'sequelize';
import Company from '../company/model';
import KaryawanBranch from './model';

export const findKaryawanBranchIds = async (karyawan_id: string, t?: Transaction): Promise<string[]> => {
  const rows = await KaryawanBranch.findAll({
    where: { karyawan_id },
    attributes: ['company_id'],
    // cabang yang sudah dihapus tidak ikut
    include: [{ model: Company, as: 'company', attributes: [], required: true }],
    transaction: t,
  });
  return rows.map((row) => row.company_id);
};

// karyawan yang memegang salah satu cabang ini
export const findKaryawanIdsByBranches = async (companyIds: string[], t?: Transaction): Promise<string[]> => {
  const rows = await KaryawanBranch.findAll({
    where: { company_id: { [Op.in]: companyIds } },
    attributes: ['karyawan_id'],
    transaction: t,
  });
  return [...new Set(rows.map((row) => row.karyawan_id))];
};

// sync penuh: cabang yang tidak ada di daftar dilepas, yang belum ada ditambahkan
export const syncKaryawanBranches = async (
  karyawan: { id: string; owner_id: string },
  companyIds: string[],
  requester: { user_id: string; email: string },
  t: Transaction
): Promise<void> => {
  const removed = { karyawan_id: karyawan.id, company_id: { [Op.notIn]: companyIds } };
  await KaryawanBranch.update({ deleted_by: requester.email }, { where: removed, transaction: t });
  await KaryawanBranch.destroy({ where: removed, transaction: t });

  const existing = new Set(await findKaryawanBranchIds(karyawan.id, t));
  await KaryawanBranch.bulkCreate(
    companyIds
      .filter((company_id) => !existing.has(company_id))
      .map((company_id) => ({
        karyawan_id: karyawan.id,
        company_id,
        user_id: requester.user_id,
        owner_id: karyawan.owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      })),
    { transaction: t }
  );
};
