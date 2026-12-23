import type { FeedbackType } from './model';

// body POST /feedbacks (multipart/form-data, file di field `attachment`).
// nomor, status, pelapor & data lampiran ditentukan server — tidak dipercaya dari client
export interface CreateFeedbackInput {
  type: FeedbackType;
  title: string;
  module: string;
  details: string;
}
