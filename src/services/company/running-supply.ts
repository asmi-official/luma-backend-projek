import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import { RECEIVABLE } from '../customer-credits/bill-sql';
import { suppliesBusinesses } from './business-type';

/** Nomor dokumen yang belum selesai di satu cabang dan hanya bisa dibuka cabang pemasok. PO dan return-nya tetap terbuka di semua cabang */
const findRunningDocument = async (company_id: string, t: Transaction): Promise<string | undefined> => {
  const [row] = await sequelize.query<{ number: string }>(
    `SELECT o.so_no AS number FROM sales_orders o WHERE o.company_id = :company_id AND (o.status IN ('waiting', 'confirmed', 'paid') OR (${RECEIVABLE}))
     UNION ALL
     SELECT return_no FROM return_orders WHERE company_id = :company_id AND type = 'sales' AND status IN ('proposed', 'revising', 'open')
     UNION ALL
     SELECT production_no FROM productions WHERE company_id = :company_id AND status = 'running'
     LIMIT 1`,
    { replacements: { company_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return row?.number;
};

/** Sales Order, Piutang, dan Produksi hilang kalau jenisnya menjadi eceran saja, jadi dokumennya harus selesai dulu */
export const assertTypeChangeable = async (company: { id: string; business_type_id: string }, business_type_id: string, t: Transaction): Promise<void> => {
  if (business_type_id === company.business_type_id) return;
  if (!(await suppliesBusinesses(company, t)) || (await suppliesBusinesses({ business_type_id }, t))) return;
  const number = await findRunningDocument(company.id, t);
  if (number) throw invalid('business_type_id', `Jenis usaha belum bisa diganti karena ${number} masih berjalan. Selesaikan atau batalkan dulu`);
};
