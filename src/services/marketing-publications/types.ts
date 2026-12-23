export type Requester = { user_id: string; role: string; email: string };

// rentang kalender tayang: from & to berupa tanggal/waktu ISO (kosong = kemarin s.d. 7 hari ke depan)
export interface PublicationListQuery {
  company_id?: string; // kosong = semua cabang yang boleh dibuka
  from?: string;
  to?: string;
  schedule_id?: string;
  status?: string;
}

// tayang manual (atau yang gagal tapi sudah diunggah sendiri) ditandai sudah tayang, boleh dengan link post-nya
export interface MarkPublishedInput {
  permalink?: string | null;
}
