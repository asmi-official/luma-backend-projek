import FlexParam from '../flex-params/model';
import { BadRequestError } from '../../utils/app-error';
import { CONTENT_FORMAT_TYPE, CONTENT_MEDIA_TYPES, VIDEO_DURATIONS, type ContentMediaType } from './model';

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

/** Jenis konten (gambar / video) & durasi video dari body Buat Konten atau jadwal tayang */
export const parseMediaChoice = (input: { media_type?: unknown; duration_sec?: unknown }) => {
  const media_type = (input.media_type ?? 'image') as ContentMediaType;
  if (!CONTENT_MEDIA_TYPES.includes(media_type)) {
    throw new BadRequestError('Validasi gagal', [{ field: 'media_type', message: 'Jenis konten harus gambar atau video' }]);
  }
  if (media_type === 'image') return { media_type, duration_sec: null };
  const duration_sec = Number(input.duration_sec ?? VIDEO_DURATIONS[0]);
  if (!VIDEO_DURATIONS.includes(duration_sec)) {
    throw new BadRequestError('Validasi gagal', [{ field: 'duration_sec', message: `Durasi video harus ${VIDEO_DURATIONS.join(', ')} detik` }]);
  }
  return { media_type, duration_sec };
};
