import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import { hasSupplyMenu } from './business-type';

/** Nomor dokumen Supply Chain yang belum selesai di satu cabang, termasuk debit dan credit note yang menunya ikut hilang */
const findRunningDocument = async (company_id: string, t: Transaction): Promise<string | undefined> => {
  const [row] = await sequelize.query<{ number: string }>(
    `SELECT so_no AS number FROM sales_orders WHERE company_id = :company_id AND status IN ('waiting', 'confirmed', 'paid')
     UNION ALL
     SELECT po_no FROM purchase_orders WHERE company_id = :company_id AND status <> 'cancelled' AND (status <> 'received' OR paid_at IS NULL)
     UNION ALL
     SELECT return_no FROM return_orders WHERE company_id = :company_id AND status = 'open'
     UNION ALL
     SELECT note_no FROM debit_notes WHERE company_id = :company_id AND status IN ('proposed', 'revising', 'open')
     UNION ALL
     SELECT note_no FROM credit_notes WHERE company_id = :company_id AND status IN ('review', 'proposed', 'revising', 'transfer')
     LIMIT 1`,
    { replacements: { company_id }, type: QueryTypes.SELECT, transaction: t }
  );
  return row?.number;
};

/** Menu Supply Chain hilang kalau jenisnya menjadi eceran saja, jadi dokumennya harus selesai dulu */
export const assertTypeChangeable = async (company: { id: string; business_type_id: string }, business_type_id: string, t: Transaction): Promise<void> => {
  if (business_type_id === company.business_type_id) return;
  if (!(await hasSupplyMenu(company, t)) || (await hasSupplyMenu({ business_type_id }, t))) return;
  const number = await findRunningDocument(company.id, t);
  if (number) throw invalid('business_type_id', `Jenis usaha belum bisa diganti karena ${number} masih berjalan. Selesaikan atau batalkan dulu`);
};
