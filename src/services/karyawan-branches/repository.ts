import { literal, Transaction } from 'sequelize';
import sequelize from '../../databases';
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

// subquery id karyawan yang memegang salah satu cabang ini, supaya daftar id-nya tidak lewat aplikasi
export const karyawanIdsInBranches = (companyIds: string[]) => {
  const ids = companyIds.map((id) => sequelize.escape(id)).join(', ') || 'NULL';
  return literal(`(SELECT karyawan_id FROM karyawan_branches WHERE deleted_at IS NULL AND company_id IN (${ids}))`);
};

// sync penuh: cabang yang tidak ada di daftar dilepas, yang belum ada ditambahkan
export const syncKaryawanBranches = async (
  karyawan: { id: string; owner_id: string },
  companyIds: string[],
  requester: { user_id: string; email: string },
  t: Transaction
): Promise<void> => {
  const rows = await KaryawanBranch.findAll({
    where: { karyawan_id: karyawan.id },
    attributes: ['id', 'company_id'],
    transaction: t,
  });
  const existing = rows.map((row) => row.company_id);
  const removedIds = rows.filter((row) => !companyIds.includes(row.company_id)).map((row) => row.id);
  const added = companyIds.filter((company_id) => !existing.includes(company_id));

  // soft delete dan pencatat penghapusnya dalam satu UPDATE
  if (removedIds.length > 0) {
    await KaryawanBranch.update(
      { deleted_by: requester.email, deleted_at: new Date() },
      { where: { id: removedIds }, transaction: t }
    );
  }
  if (added.length === 0) return;

  await KaryawanBranch.bulkCreate(
    added.map((company_id) => ({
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
