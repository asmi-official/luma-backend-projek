export type Requester = { user_id: string; role: string; email: string };

/**
 * Body POST/PUT jadwal tayang (PUT mengirim isi lengkap). Kategori dipilih dari daftar (category_id) ATAU
 * diketik (category_name, disimpan otomatis bila peminta punya akses menu "Kategori Konten").
 * account_ids: akun sosial media yang BOLEH dipakai jadwal ini. Jam tayang "HH:MM" WIB.
 */
export interface ScheduleInput {
  name?: string;
  brief_id?: string;
  category_id?: string;
  category_name?: string;
  theme?: string | null;
  media_type?: string; // image (bawaan) | video
  duration_sec?: number; // video: 8, 16, atau 24
  repeat_type?: string;
  days_of_week?: unknown;
  publish_times?: unknown;
  start_date?: string;
  end_date?: string | null;
  account_ids?: unknown;
  reference_asset_ids?: unknown;
  is_active?: boolean;
}
