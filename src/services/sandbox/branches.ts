import type { CreateCompanyInput } from '../company/types';
import { createCompanyService } from '../company/service';
import { OWNER_ROLE } from '../users/model';
import type { SeedContext } from './types';

type BranchInput = Pick<CreateCompanyInput, 'company_name' | 'address' | 'phone' | 'open_time' | 'close_time' | 'tax_rate' | 'business_type_id'>;

/** Yang pertama menjadi Pusat, dan yang lain menunjuk ke situ. Balasannya id baru dengan urutan yang sama */
export const createBranches = async ({ t, own }: SeedContext, branches: BranchInput[]): Promise<string[]> => {
  const ids: string[] = [];
  for (const { company_name, address, phone, open_time, close_time, tax_rate, business_type_id } of branches) {
    const company = await createCompanyService(
      { company_name, address, phone, open_time, close_time, tax_rate, business_type_id, ...own, company_cabang: ids.length > 0, header_id: ids[0] },
      { user_id: own.owner_id, role: OWNER_ROLE },
      t
    );
    ids.push(company.id);
  }
  return ids;
};
