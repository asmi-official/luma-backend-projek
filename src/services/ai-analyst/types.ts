export type Requester = { user_id: string; role: string; email: string };

/** Satu pesan percakapan dengan Chat AI, seperti yang ditampilkan di layar */
export interface AnalystMessage {
  role: 'user' | 'assistant';
  content: string;
  /** jumlah lampiran pesan ini; file-nya dikirim di field files, urut dari pesan pertama */
  file_count?: number;
}

export interface AnalystChatInput {
  /** riwayat percakapan, pesan terakhir dari user; berupa teks JSON bila dikirim sebagai form-data */
  messages?: AnalystMessage[] | string;
  /** id percakapan dari layar (memori percakapan di middleware) */
  conversation_id?: string;
}

/** File yang dibuat AI: isinya masih markdown, menjadi file sebenarnya saat diunduh (POST /ai-analyst/files) */
export interface AnalystFile {
  /** nama file dengan ekstensi .pdf, .docx, .xlsx, .csv, atau .md */
  name: string;
  content: string;
}

export interface AnalystChatResult {
  answer: string;
  files: AnalystFile[];
}
