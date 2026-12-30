export interface CreateProductionInput {
  product_id?: string;
  quantity?: unknown;
  worker_name?: unknown;
}

export interface FinishProductionInput {
  result_quantity?: unknown;
  /** Wajib kalau hasilnya kurang dari rencana */
  failure_note?: unknown;
}

export type MaterialPlanQuery = { product_id?: string; quantity?: string };

export type ProductionListQuery = { status?: string; company_id?: string; search?: string };
