import { NotFoundError } from '../../utils/app-error';
import { canWriteMarketing } from './tools';
import type { McpCaller } from './types';

/**
 * Perintah garis miring yang ditawarkan sambungan ini di aplikasi AI yang mendukungnya. Di aplikasi lain perintahnya
 * diketik sebagai pesan biasa, dan dikenali dari petunjuk di INSTRUCTIONS (messages.ts).
 */
export const CONTENT_COMMAND = '/agent-luma-konten';

const CONTENT_PROMPT = {
  name: CONTENT_COMMAND.slice(1),
  title: 'Kerjakan konten Luma',
  description: 'Mengambil brief konten yang menunggu di Luma, membuat gambar dan captionnya, lalu mengirimkannya kembali.',
};

const CONTENT_STEPS =
  'Kerjakan semua konten yang menunggu di Luma. Panggil luma_content_requests, buat gambar dan caption setiap konten mengikuti brief-nya, ' +
  'periksa dengan luma_preview_images, lalu kirim satu per satu dengan luma_submit_content. Setelah selesai, tulis ringkasan singkat isinya.';

export const listLumaPrompts = (caller: McpCaller) => (canWriteMarketing(caller) ? [CONTENT_PROMPT] : []);

export const getLumaPrompt = (name: unknown, caller: McpCaller) => {
  const prompt = listLumaPrompts(caller).find((row) => row.name === name);
  if (!prompt) throw new NotFoundError('Perintah ini tidak tersedia');
  return { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: CONTENT_STEPS } }] };
};
