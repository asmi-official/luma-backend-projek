export interface CreateFlexParamInput {
  company_id?: string | null;   // khusus CATEGORY_OWNER: cabang pemilik, default Pusat
  type_param: string;
  value_param: string;
  description?: string;
  user_id: string;
  header_id?: string;
  icon?: string;
  color_icon?: string;
  color_bg_icon?: string;
  active?: boolean;
  created_by: string;
  updated_by: string;
}

export interface UpdateFlexParamInput {
  company_id?: string | null;   // tidak bisa diubah
  type_param?: string;
  value_param?: string;
  description?: string;
  header_id?: string;
  icon?: string;
  color_icon?: string;
  color_bg_icon?: string;
  active?: boolean;
  updated_by: string;
}

export interface CopyCategoriesInput {
  from_company_id: string;
  company_ids: string[];     // cabang tujuan
  category_ids?: string[];   // tidak dikirim = semua kategori cabang asal
  update_existing?: boolean; // kategori yang sudah ada disamakan dengan asalnya, default dilewati
}
