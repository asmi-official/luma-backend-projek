import path from 'path';
import { Op } from 'sequelize';
import { readDocumentFile } from '../documents/service';
import type { GeneratedContent } from './context';
import MarketingContent from './model';

/**
 * Konten satu jadwal di hari yang sama bertopik sama di semua platform dan Story-nya, dan gambar yang sama tidak
 * dibuat dua kali. Caption tetap ditulis per platform.
 */

/** Jeda Story dari postingannya, bila jadwal menyertakan Story */
export const STORY_DELAY_MS = 30 * 60 * 1000;

const MIME_BY_EXTENSION: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// jam postingan dan jam Story-nya; jadwal tanpa Story hanya jamnya sendiri
const slotTimes = (content: MarketingContent, scheduledAt: Date): Date[] => {
  const schedule = content.get('schedule') as { with_story: boolean } | null;
  if (!schedule?.with_story) return [scheduledAt];
  const other = content.media_type === 'story' ? -STORY_DELAY_MS : STORY_DELAY_MS;
  return [scheduledAt, new Date(scheduledAt.getTime() + other)];
};

/** Topik yang sudah dipilih AI untuk konten lain di slot ini */
export const siblingTopic = async (content: MarketingContent): Promise<string | null> => {
  if (!content.schedule_id || !content.scheduled_at) return null;
  const sibling = await MarketingContent.findOne({
    where: {
      id: { [Op.ne]: content.id },
      schedule_id: content.schedule_id,
      scheduled_at: slotTimes(content, content.scheduled_at),
      category_id: content.category_id,
      prompt: { [Op.ne]: '' },
    },
    attributes: ['prompt'],
    order: [['created_at', 'ASC']],
  });
  return sibling?.prompt ?? null;
};

/** Gambar jadi milik platform lain di jam yang sama. Buat ulang selalu membuat gambar baru */
export const siblingImage = async (content: MarketingContent): Promise<Omit<GeneratedContent, 'caption'> | null> => {
  if (!content.schedule_id || !content.scheduled_at || content.result_file_id) return null;
  const sibling = await MarketingContent.findOne({
    where: {
      id: { [Op.ne]: content.id },
      schedule_id: content.schedule_id,
      scheduled_at: content.scheduled_at,
      media_type: content.media_type,
      format_id: content.format_id,
      prompt: content.prompt,
      status: ['draft', 'approved'],
      result_url: { [Op.ne]: null },
    },
    attributes: ['style_notes', 'image_prompt', 'image_model', 'result_url'],
  });
  const extension = path.extname(sibling?.result_url ?? '').toLowerCase();
  const mimeType = MIME_BY_EXTENSION[extension];
  const buffer = mimeType ? readDocumentFile(sibling!.result_url!) : null;
  if (!sibling || !mimeType || !buffer) return null;
  return {
    style_notes: sibling.style_notes,
    prompt: sibling.image_prompt ?? '',
    media: { buffer, mimeType, model: sibling.image_model, extension },
    thumbnail: null,
  };
};
