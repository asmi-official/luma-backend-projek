export type Requester = { user_id: string; role: string; email: string };

export interface CreateAssetFolderInput {
  name?: string;
}

export type UpdateAssetFolderInput = CreateAssetFolderInput;

// multipart/form-data: file di field "file", frame video (opsional) di field "thumbnail"
export interface CreateAssetInput {
  folder_id?: string;
  name?: string;
}

export interface UpdateAssetInput {
  name?: string;
  folder_id?: string; // pindah folder
}

export interface AssetListQuery {
  folder_id?: string;
  media_type?: string;
  search?: string;
}
