import type { Transaction } from 'sequelize';
import type Product from '../products/model';
import type Promo from '../promos/model';

export interface SeedContext {
  t: Transaction;
  now: number;
  /** Kolom pemilik yang sama di semua tabel: usaha contoh, bukan Owner aslinya */
  own: { owner_id: string; user_id: string; created_by: string; updated_by: string };
}

/** Cabang usaha contoh yang sudah tersimpan, beserta katalognya */
export interface SeededBranch {
  id: string;
  tax_rate: number;
  products: Product[];
  promos: Promo[];
}

/** Karyawan usaha contoh: role dan cabangnya mengikuti sumbernya, orangnya karangan */
export interface EmployeeSeed {
  role: string;
  active: boolean;
  branch_id: string;
  access_branch_ids: string[];
}

export interface SeededBusiness {
  branches: SeededBranch[];
  employees: EmployeeSeed[];
  /** Metode yang aktif (id di flex_params); null = semua */
  payment_param_ids: string[] | null;
}
