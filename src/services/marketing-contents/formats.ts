import FlexParam from '../flex-params/model';
import { BadRequestError } from '../../utils/app-error';
import { CONTENT_FORMAT_TYPE, CONTENT_MEDIA_TYPES, STORY_TEMPLATES, VIDEO_DURATIONS, type ContentMediaType, type StoryTemplate } from './model';

// format hasil per platform (value_param CONTENT_FORMATS): TikTok vertikal penuh, lainnya feed 4:5.
// Video selalu vertikal penuh (Reels, TikTok, video Facebook)
const FORMAT_BY_PLATFORM: Record<string, string> = { tiktok: '1080x1920' };
const DEFAULT_FORMAT = '1080x1350';
const VIDEO_FORMAT = '1080x1920';

const formatIds = new Map<string, string>();

/** id format konten (flex_params global) untuk platform & jenis konten ini; dipakai jadwal tayang & Buat Konten */
export const formatIdFor = async (platformName: string, mediaType: ContentMediaType = 'image'): Promise<string> => {
  const value = mediaType === 'video' ? VIDEO_FORMAT : (FORMAT_BY_PLATFORM[platformName.trim().toLowerCase()] ?? DEFAULT_FORMAT);
  const cached = formatIds.get(value);
  if (cached) return cached;
  const format = await FlexParam.findOne({ where: { type_param: CONTENT_FORMAT_TYPE, value_param: value, owner_id: null, active: true } });
  if (!format) throw new Error(`Format konten ${value} belum ada di flex_params (${CONTENT_FORMAT_TYPE})`);
  formatIds.set(value, format.id);
  return format.id;
};

/** Jenis konten (gambar / video), durasi, template cerita, teks layar & backsound video dari body Buat Konten atau jadwal tayang */
export const parseMediaChoice = (input: { media_type?: unknown; duration_sec?: unknown; story_template?: unknown; with_text_overlay?: unknown; with_music?: unknown }) => {
  const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);
  const media_type = (input.media_type ?? 'image') as ContentMediaType;
  if (!CONTENT_MEDIA_TYPES.includes(media_type)) throw invalid('media_type', 'Jenis konten harus gambar atau video');
  if (media_type === 'image') return { media_type, duration_sec: null, story_template: null, with_text_overlay: true, with_music: true };

  const duration_sec = Number(input.duration_sec ?? VIDEO_DURATIONS[0]);
  if (!VIDEO_DURATIONS.includes(duration_sec)) throw invalid('duration_sec', `Durasi video harus ${VIDEO_DURATIONS.join(', ')} detik`);
  const story_template = (input.story_template ?? 'product_showcase') as StoryTemplate;
  if (!STORY_TEMPLATES.includes(story_template)) throw invalid('story_template', 'Template cerita harus drama dialog atau showcase produk');
  const with_text_overlay = input.with_text_overlay === undefined || input.with_text_overlay === null ? true : input.with_text_overlay === true;
  const with_music = input.with_music === undefined || input.with_music === null ? true : input.with_music === true;
  return { media_type, duration_sec, story_template, with_text_overlay, with_music };
};
