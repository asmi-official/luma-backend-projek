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
  media_type?: string; // image (bawaan) | carousel | story | video
  slide_count?: number; // carousel: 3, 4, atau 5
  duration_sec?: number; // video: 30, 45, atau 60
  story_template?: string; // video: drama_dialog | product_showcase (bawaan)
  with_text_overlay?: boolean; // video: teks layar ditempel (bawaan true)
  with_music?: boolean; // video: backsound dibuat AI (bawaan true)
  repeat_type?: string;
  days_of_week?: unknown;
  publish_times?: unknown;
  start_date?: string;
  end_date?: string | null;
  account_ids?: unknown;
  reference_asset_ids?: unknown;
  is_active?: boolean;
}
