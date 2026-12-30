import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import FlexParam from '../flex-params/model';
import MaterialUse from '../material-uses/model';
import Product from '../products/model';

/** Antrean per usaha sampai transaksinya selesai */
export const lockBusiness = async (owner_id: string, t: Transaction): Promise<void> => {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:owner_id))', { replacements: { owner_id }, type: QueryTypes.SELECT, transaction: t });
};

/** Menghapus permanen semua baris milik satu usaha. Tabel baru yang punya owner_id otomatis ikut */
export const deleteBusinessData = async (owner_id: string, t: Transaction): Promise<void> => {
  // merujuk Inventory, jadi dihapus paling awal
  const first = [MaterialUse];
  // dirujuk tabel lain, jadi dihapus paling akhir
  const last = [Product, Company, FlexParam];
  const others = Object.values(sequelize.models).filter(
    (model) => 'owner_id' in model.getAttributes() && ![...first, ...last].some((referenced) => referenced === model)
  );
  for (const model of [...first, ...others, ...last]) await model.unscoped().destroy({ where: { owner_id }, force: true, transaction: t });
};
