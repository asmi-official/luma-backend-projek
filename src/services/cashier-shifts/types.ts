export interface OpenShiftInput {
  company_id?: string;
  /** Modal di laci, boleh 0 */
  opening_cash?: number;
}

export interface CloseShiftInput {
  /** Uang di laci yang dihitung kasir */
  closing_cash?: number;
  note?: string | null;
}
