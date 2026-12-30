export interface CreateCompanyInput {
  company_name: string;
  company_cabang?: boolean;
  address?: string | null;
  phone?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  tax_rate?: string | number;
  business_type_id?: string;
  user_id: string;
  header_id?: string;
  created_by: string;
  updated_by: string;
}

export interface UpdateCompanyInput {
  company_name?: string;
  company_cabang?: boolean;
  address?: string | null;
  phone?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  header_id?: string;
  updated_by: string;
}

// akun pengelola cabang — opsional, mengikuti toggle "Aktifkan akun pengelola" di form.
// kalau diisi, user baru dibuat dengan type_user = 'pengelola_cabang'
// dan company_id otomatis menunjuk ke cabang yang sedang dibuat
export interface CabangManagerInput {
  username: string;
  full_name: string;
  email: string;
  password: string;
  role: string;
  phone: string;   // wajib: kolom users.phone unik & 10-15 digit
}

// cabang disimpan sebagai baris `companies` dengan company_cabang = true,
// header_id menunjuk ke company pusat milik owner
export interface CreateCabangInput {
  company_name: string;       // Nama Cabang
  address: string;            // Alamat
  phone: string;              // Nomor Telepon / WhatsApp
  open_time: string;          // Jam Operasional (Buka)
  close_time: string;         // Jam Operasional (Tutup)
  tax_rate?: string | number; // Pajak di Kasir dalam persen, default 0
  business_type_id?: string;  // Jenis usaha (flex_params BUSINESS_TYPE), default Layanan & Penjualan
  bank_name?: string;         // Rekening untuk transfer Sales Order; ketiganya atau tidak sama sekali
  bank_account_no?: string;
  bank_account_name?: string;
  manager?: CabangManagerInput | null;
}

// ubah akun pengelola cabang. semua field opsional:
// kirim hanya yang mau diganti, mis. { password } untuk reset password.
// kalau cabang belum punya pengelola, data ini dipakai membuat akunnya
export interface UpdateCabangManagerInput {
  username?: string;
  full_name?: string;
  email?: string;
  password?: string;
  role?: string;
  phone?: string;
}

export interface UpdateCabangInput {
  company_name?: string;
  address?: string;
  phone?: string;
  open_time?: string;
  close_time?: string;
  tax_rate?: string | number;
  business_type_id?: string;
  bank_name?: string;         // Rekening untuk transfer Sales Order; ketiganya atau tidak sama sekali
  bank_account_no?: string;
  bank_account_name?: string;
  manager?: UpdateCabangManagerInput | null;
}
