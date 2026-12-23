export interface CreateKaryawanInput {
  namaLengkap: string;
  email: string;
  nomorHp: string;
  idKaryawan?: string;
  cabangId: string;                   // tempat kerja
  cabangIds?: string[];               // cabang yang boleh dikelola; cabangId selalu ikut
  role: string;
  flexParamsRoleId?: string | null;   // id role di flex_params (type_param = ROLE_OWNER)
  loginAccess: boolean;
  username?: string;
  password?: string;
}

export interface UpdateKaryawanInput {
  namaLengkap?: string;
  email?: string;
  nomorHp?: string;
  idKaryawan?: string;
  cabangId?: string;
  cabangIds?: string[];
  role?: string;
  flexParamsRoleId?: string | null;
  loginAccess?: boolean;
  username?: string;
  password?: string;
}

export interface ResetKaryawanPasswordInput {
  password: string;
}

export interface KaryawanListQuery {
  search?: string;
  role?: string;
  cabangId?: string;
  branchId?: string;
  status?: string;
  sort?: string;
  order?: string;
}
