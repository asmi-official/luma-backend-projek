export type Requester = { user_id: string; role: string; email: string };

/** Query semua endpoint Dashboard */
export interface DashboardQuery {
  /** today, 7d (bawaan), 30d, 3m, 6m, year, atau custom */
  period?: unknown;
  /** YYYY-MM-DD, hanya untuk custom */
  start_date?: unknown;
  end_date?: unknown;
  /** kosong = semua cabang yang boleh dibuka peminta */
  company_id?: unknown;
}

export type InsightTopic = 'penjualan' | 'jam' | 'produk' | 'bundling' | 'promo' | 'stok';

/** Tulisan AI; bagian penting di summary diapit ** */
export interface Insight {
  headline: string;
  summary: string;
  recommendations: { topic: InsightTopic; title: string; body: string }[];
}

export type InsightState =
  | { status: 'empty' } // belum ada penjualan untuk dianalisis
  | { status: 'processing' }
  | { status: 'failed'; message: string }
  | ({ status: 'done'; generated_at: Date } & Insight);
