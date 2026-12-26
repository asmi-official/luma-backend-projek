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
  mcp_connection_id?: string | null; // AI pembuat gambarnya lewat Luma MCP; kosong = AI Luma
  is_manual?: boolean; // gambarnya diunggah sendiri (bawaan false)
  media_type?: string; // image (bawaan) | carousel | story | video
  slide_count?: number; // carousel: 3, 4, atau 5
  duration_sec?: number; // video: 30, 45, atau 60
  story_template?: string; // video: drama_dialog | product_showcase (bawaan)
  with_text_overlay?: boolean; // video: teks layar ditempel (bawaan true)
  with_music?: boolean; // video: backsound dibuat AI (bawaan true)
}

/** Unggah Konten (multipart): gambar yang sudah jadi di field "images", urut; feed dengan beberapa gambar = slide */
export interface UploadContentInput {
  company_id?: string; // cabang pemilik, default Pusat
  placement?: string; // feed | story
  account_ids?: unknown;
  caption?: string; // tidak dipakai Story
  publish_at?: string | null; // kosong = segera
}

export interface UpdateContentInput {
  caption?: string | null;
}

// buat ulang: perintah boleh diganti, referensi & pilihan lain tetap
export interface RegenerateContentInput {
  prompt?: string;
}

export interface ContentListQuery {
  company_id?: string; // kosong = semua cabang yang boleh dibuka
  status?: string;
  schedule_id?: string;
  platform_id?: string;
  category_id?: string;
  brief_id?: string;
}

// ubah satu adegan video: teks layar saja = sambung ulang; dialog = klip adegan dibuat ulang
export interface UpdateSceneInput {
  on_screen_text?: string | null;
  dialog?: string | null;
  music_level?: string; // full | soft | none
}
