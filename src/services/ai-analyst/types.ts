export type Requester = { user_id: string; role: string; email: string };

/** Satu pertanyaan ke Chat AI (JSON, atau form-data bila membawa lampiran di field files) */
export interface AnalystChatInput {
  /** kosong = obrolan baru; riwayatnya dibaca server dari obrolan ini */
  chat_id?: string;
  content?: string;
  /**
   * Sepanjang field files: '' = lampiran pertanyaan ini, selain itu id pesan lama yang membawanya. Server tidak
   * menyimpan lampiran, jadi layar mengirim ulang yang masih dipegangnya. Teks JSON di form-data.
   */
  file_message_ids?: string[] | string;
}

/** File yang dibuat AI: isinya masih markdown, menjadi file sebenarnya saat diunduh (POST /ai-analyst/files) */
export interface AnalystFile {
  /** nama file dengan ekstensi .pdf, .docx, .xlsx, .csv, atau .md */
  name: string;
  content: string;
}

/** Satu tanya jawab */
export interface AnalystMessage {
  id: string;
  question: string;
  /** nama lampiran pertanyaannya */
  attachments: string[];
  answer: string;
  files: AnalystFile[];
  created_at: Date;
}

export interface AnalystChatResult {
  chat_id: string;
  message: AnalystMessage;
}

/** Hasil GET /ai-analyst/answers/:id */
export type AnalystAnswer = { status: 'processing' } | ({ status: 'done' } & AnalystChatResult);

export interface AnalystChatDetail {
  id: string;
  title: string;
  messages: AnalystMessage[];
  /** masih ada pesan yang lebih lama */
  has_more: boolean;
}
