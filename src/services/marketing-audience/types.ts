export type Requester = { user_id: string; role: string; email: string };

export interface AudienceQuery {
  company_id?: string; // kosong = semua cabang yang boleh dibuka
}

export interface AudiencePostQuery extends AudienceQuery {
  social_account_id?: string;
  search?: string; // dicari di caption
  category_id?: string; // 'none' = konten tanpa kategori (unggahan sendiri)
  media_type?: string;
}
