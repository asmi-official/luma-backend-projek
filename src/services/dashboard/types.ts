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

export type OpportunityId = 'bundling' | 'growing_product' | 'quiet_hours';

/** Rekomendasi AI untuk satu kartu Peluang Bisnis; temuan dan angkanya tetap dihitung layar */
export interface OpportunityAdvice {
  id: OpportunityId;
  /** Produk atau jam yang dibahas. Angka Dashboard bisa berubah setelah AI menulis, jadi layar mencocokkannya dulu */
  subject: string;
  suggestion: string;
  reason: string;
  steps: string[];
}

/** Tulisan AI; bagian penting di summary diapit ** */
export interface Insight {
  headline: string;
  summary: string;
  recommendations: { topic: InsightTopic; title: string; body: string }[];
  opportunities: OpportunityAdvice[];
}

export type InsightState =
  | { status: 'empty' } // belum ada penjualan untuk dianalisis
  | { status: 'processing' }
  | { status: 'failed'; message: string; code?: string }
  | ({ status: 'done'; generated_at: Date } & Insight);
