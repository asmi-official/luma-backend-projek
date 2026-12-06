export type Requester = { user_id: string; role: string; email: string };

/**
 * Buat Konten dari menu Konten (tanpa jadwal). account_ids: akun yang BOLEH menayangkan; satu konten dibuat per
 * platform. Kategori dipilih (category_id) ATAU diketik (category_name). prompt kosong = AI memilih ide.
 * publish_at kosong = ditayangkan segera setelah konten jadi; akun manual tetap menunggu disetujui.
 */
export interface GenerateContentInput {
  brief_id?: string;
  account_ids?: unknown;
  category_id?: string;
  category_name?: string;
  prompt?: string | null;
  reference_asset_ids?: unknown;
  publish_at?: string | null;
  media_type?: string; // image (bawaan) | video
  duration_sec?: number; // video: 8, 16, atau 24
}

export interface UpdateContentInput {
  caption?: string | null;
}

// buat ulang: perintah boleh diganti, referensi & pilihan lain tetap
export interface RegenerateContentInput {
  prompt?: string;
}

export interface ContentListQuery {
  status?: string;
  schedule_id?: string;
  platform_id?: string;
  category_id?: string;
  brief_id?: string;
}
