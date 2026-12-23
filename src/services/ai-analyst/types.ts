export type Requester = { user_id: string; role: string; email: string };

/** Satu pesan percakapan dengan Analis AI, seperti yang ditampilkan di layar */
export interface AnalystMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AnalystChatInput {
  /** riwayat percakapan, pesan terakhir dari user */
  messages?: AnalystMessage[];
  /** id percakapan dari layar (memori percakapan di middleware) */
  conversation_id?: string;
}

export interface AnalystChatResult {
  answer: string;
}
