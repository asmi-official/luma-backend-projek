import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { deleteDocumentService, deleteDocumentsService, uploadDocumentService } from '../documents/service';
import { invalid } from '../../utils/app-error';
import { contentNeedsApproval, countActivePublicationsForContent } from '../marketing-publications/repository';
import { generatedFile, SYSTEM_FILE, type GeneratedContent } from './context';
import type MarketingContent from './model';
import { MARKETING_CONTENT_FILE_REF_TYPE, MAX_CAPTION_LENGTH, type ContentSlide } from './model';
import { findContentById, updateContent } from './repository';

/** Menyimpan hasil ke konten yang barisnya sudah dibaca di transaksi ini */
export const saveResultTo = async (current: MarketingContent, result: GeneratedContent, t: Transaction): Promise<void> => {
  const { id } = current;
  const saveFile = (name: string, mimetype: string, buffer: Buffer) =>
    uploadDocumentService(
      generatedFile(name, mimetype, buffer),
      { ...SYSTEM_FILE, user_id: current.user_id, ref_id: id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
      t
    );
  const document = await saveFile(`konten-${id}${result.media.extension}`, result.media.mimeType, result.media.buffer);
  const thumbnail = result.thumbnail ? await saveFile(`konten-${id}-pratinjau.jpg`, 'image/jpeg', result.thumbnail) : null;
  // hasil dari pembuatan sebelumnya (buat ulang) diganti
  if (current.result_file_id) await deleteDocumentService(current.result_file_id, 'system', t);
  if (current.thumbnail_file_id) await deleteDocumentService(current.thumbnail_file_id, 'system', t);

  // punya tujuan tayang & semuanya akun otomatis (dari jadwal atau Buat Konten): langsung disetujui & diposting
  // saat jam tayang. Ada akun manual: tunggu disetujui pemilik
  const autoApprove = (await countActivePublicationsForContent(id, t)) > 0 && !(await contentNeedsApproval(id, t));
  await updateContent(
    id,
    {
      status: autoApprove ? 'approved' : 'draft',
      ...(autoApprove && { reviewed_at: new Date(), reviewed_by: 'system' }),
      style_notes: result.style_notes,
      image_prompt: result.prompt,
      image_model: result.media.model,
      result_file_id: document.id,
      result_url: document.file_url,
      thumbnail_file_id: thumbnail?.id ?? null,
      thumbnail_url: thumbnail?.file_url ?? null,
      caption: result.caption,
      error: null,
      finished_at: new Date(),
      updated_by: 'system',
    },
    t
  );
};

export const saveResult = (id: string, result: GeneratedContent): Promise<void> =>
  sequelize.transaction(async (t) => {
    // konten bisa dihapus selama AI bekerja: hasilnya tidak disimpan
    const current = await findContentById(id, t);
    if (current) await saveResultTo(current, result, t);
  });

/** Gambar dan caption yang dibuat di luar AI Luma, sudah diperiksa */
export interface FinishedResult {
  /** sudah seukuran formatnya, urut sesuai slide */
  pictures: Buffer[];
  caption: string | null;
  topic: string;
  /** pembuatnya, dicatat sebagai model gambar */
  maker: string;
}

const MAX_TOPIC_LENGTH = 1000;

const textOf = (value: unknown, field: string, max: number): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > max) throw invalid(field, `Maksimal ${max} karakter`);
  return text;
};

/** Caption dan topik kiriman. Story tidak punya caption; topik yang sudah ditentukan pemilik tidak diganti */
export const parseResultText = (content: MarketingContent, input: { caption?: unknown; topic?: unknown }) => {
  const caption = content.media_type === 'story' ? null : textOf(input.caption, 'caption', MAX_CAPTION_LENGTH);
  if (caption === '') throw invalid('caption', 'Caption wajib diisi');
  return { caption, topic: content.prompt || textOf(input.topic, 'topic', MAX_TOPIC_LENGTH) };
};

export const assertImageCount = (content: MarketingContent, count: number, field: string): void => {
  const expected = content.media_type === 'carousel' ? content.slide_count : 1;
  if (count !== expected) throw invalid(field, `Konten ini butuh ${expected} gambar, yang dikirim ${count}`);
};

/** Sesudah ini alurnya sama dengan konten buatan AI Luma: akun otomatis langsung disetujui, akun manual ditinjau dulu */
export const saveFinishedResult = async (content: MarketingContent, result: FinishedResult, t: Transaction): Promise<void> => {
  const { id } = content;
  const { pictures, caption, topic, maker } = result;
  // slide dari percobaan AI yang berhenti di tengah diganti
  await deleteDocumentsService(content.slides.flatMap((slide) => slide.file_id ?? []), 'system', t);
  const slides: ContentSlide[] = [];
  if (content.media_type === 'carousel') {
    for (const [index, buffer] of pictures.entries()) {
      const file = generatedFile(`slide-${index + 1}-${id}.jpg`, 'image/jpeg', buffer);
      const document = await uploadDocumentService(file, { ...SYSTEM_FILE, user_id: content.user_id, ref_id: id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE }, t);
      slides.push({ prompt: null, file_id: document.id, url: document.file_url });
    }
  }
  await updateContent(id, { prompt: topic, slides, started_at: content.mcp_called_at }, t);
  const media = { buffer: pictures[0]!, mimeType: 'image/jpeg', model: maker, extension: '.jpg' };
  await saveResultTo(content, { style_notes: null, prompt: '', media, thumbnail: null, caption }, t);
};
