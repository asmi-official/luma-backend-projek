export type Requester = { user_id: string; role: string; email: string };

export interface AudienceQuery {
  company_id?: string; // kosong = semua cabang yang boleh dibuka
}

export interface AudiencePostQuery extends AudienceQuery {
  social_account_id?: string;
}
