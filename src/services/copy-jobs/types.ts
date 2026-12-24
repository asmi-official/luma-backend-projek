import type { Transaction } from 'sequelize';

export type CopyKind = 'PRODUCT' | 'CATEGORY';

export interface CopyProgress {
  source_name: string;
  progress: number; // persen
}

/** Hasil di satu cabang tujuan */
export interface CopyResult {
  company_id: string;
  company_name: string;
  copied: number;
  updated: number;
  skipped: number;
  // hanya salin produk: bagian dari skipped yang kategorinya belum ada di cabang itu
  without_category?: number;
  missing_categories?: { name: string; products: number }[];
}

export interface CopyReport {
  source_name: string;
  results: CopyResult[];
}

export interface CopyJob {
  id: string;
  kind: CopyKind;
  source_name: string;
}

/** Dipanggil dengan jumlah yang baru selesai */
export type OnProgress = (count: number) => void;

/** Isi salinannya, dalam satu transaksi. `cleanup` dijalankan paling akhir, untuk hal yang tidak bisa dibatalkan */
export type CopyWork = (t: Transaction, track: (total: number) => OnProgress) => Promise<{ results: CopyResult[]; cleanup?: () => Promise<void> }>;

/** Salinan yang sudah tercatat; `run` dipanggil sesudah balasannya terkirim dan tidak pernah melempar error */
export interface StartedCopy {
  id: string;
  run: () => Promise<void>;
}
