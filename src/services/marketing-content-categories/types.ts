export type Requester = { user_id: string; role: string; email: string };

// description = arahan gaya caption untuk AI (kategori hanya dipakai saat menulis caption, bukan gambar)
export interface CreateContentCategoryInput {
  name?: string;
  description?: string | null;
}

export interface UpdateContentCategoryInput extends CreateContentCategoryInput {
  active?: boolean;
}
