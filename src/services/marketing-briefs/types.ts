// body JSON. Daftar (hashtags, brand_colors) dikirim sebagai array string
export interface CreateBriefInput {
  company_id?: string; // cabang pemilik, default Pusat; tidak bisa diubah
  brand_name?: string;
  description?: string | null;
  target_audience?: string | null;
  brand_colors?: unknown;
  hashtags?: unknown;
  notes?: string | null;
  is_active?: boolean;
}

// semua opsional; field yang tidak dikirim tidak diubah
export type UpdateBriefInput = CreateBriefInput;

// multipart/form-data: file di field "file", sisanya teks (nilai boolean & angka datang sebagai string).
// Aset baru wajib punya file ATAU product_id (memakai foto produk itu)
export interface CreateBriefAssetInput {
  kind?: string;
  name?: string;
  product_id?: string;
}

export interface UpdateBriefAssetInput {
  kind?: string;
  name?: string;
  product_id?: string; // kosong ("") = lepas dari produk
  position?: string | number;
  is_active?: string | boolean;
}

export type Requester = { user_id: string; role: string; email: string };
