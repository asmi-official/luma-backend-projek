import type { Transaction } from 'sequelize';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { findBriefById } from '../marketing-briefs/repository';
import { publishFromNow } from '../marketing-publications/repository';
import { canvasOf } from './canvas';
import { aspectLabel, loadContext, type FlexParamLike, type GenerationContext } from './context';
import type MarketingContent from './model';
import { findContentById, lockContents } from './repository';
import { describeBrief } from './requests';
import { assertImageCount, parseResultText, saveFinishedResult } from './result';
import { getContentByIdService } from './service';
import type { Requester } from './types';
import { fitUploads } from './upload';

/**
 * Cara manual: brief-nya disalin ke AI mana saja (juga yang gratis dan tidak bisa tersambung ke Luma), lalu gambarnya
 * diunggah kembali. Berlaku juga untuk konten yang gagal dibuat AI Luma atau masih ditunggu dari AI lain.
 */

const isWaiting = (content: MarketingContent): boolean =>
  Boolean(content.brief_id) &&
  content.media_type !== 'video' &&
  (content.status === 'failed' || (content.status === 'queued' && (content.is_manual || content.mcp_connection_id !== null)));

const assertWaiting = (content: MarketingContent): void => {
  if (isWaiting(content)) return;
  throw new ConflictError('Konten ini tidak menunggu gambar', [{ field: 'status', message: 'Gambarnya sudah ada, atau sedang dibuat AI Luma' }]);
};

type BriefDetail = Awaited<ReturnType<typeof describeBrief>>;

const imageRequest = ({ content, platform, format }: GenerationContext): string => {
  const size = `ukuran ${aspectLabel(format)}`;
  if (content.media_type === 'story') return `Buatkan 1 gambar Story ${platform}, ${size}.`;
  if (content.media_type !== 'carousel') return `Buatkan 1 gambar postingan ${platform}, ${size}.`;
  return `Buatkan ${content.slide_count} gambar slide ${platform} yang bersambung, ${size}. Buat satu per satu sebagai gambar terpisah, dengan gaya dan warna latar yang sama di semua slide, kecuali aturan di bawah meminta lain. Slide pertama memancing orang menggeser, slide terakhir berisi ajakan dan logo.`;
};

const promptOf = (context: GenerationContext, detail: BriefDetail): string => {
  const { content, category } = context;
  const needsCaption = content.media_type !== 'story';
  const lines = [
    imageRequest(context),
    content.prompt ? `Topik: ${content.prompt}` : 'Topik: pilih sendiri ide baru yang cocok dengan brand dan kategorinya.',
    category && `Kategori: ${category.value_param}${category.description ? ` (${category.description})` : ''}`,
    `Brand: ${detail.brand_name}${detail.description ? `. ${detail.description}` : ''}`,
    detail.target_audience && `Sasaran: ${detail.target_audience}`,
    `Warna brand: ${detail.brand_colors.join(', ')}`,
    detail.notes && `Aturan yang wajib diikuti:\n${detail.notes}`,
    detail.notes && context.turnColor && `Bila aturan di atas meminta warna latar bergantian antar postingan, giliran postingan ini: ${context.turnColor}`,
    detail.moments.length > 0 && !content.prompt && `Momen terdekat: ${detail.moments.join(', ')}`,
    detail.recent_topics.length > 0 && !content.prompt && `Topik yang sudah dipakai, jangan diulang:\n${detail.recent_topics.map((topic) => `- ${topic}`).join('\n')}`,
    'Tiru gaya gambar contoh yang saya lampirkan, dan pakai logo aslinya. Jangan mengarang harga, diskon, atau promo.',
    needsCaption && `Setelah gambarnya jadi, tulis captionnya${detail.hashtags.length > 0 ? `, diakhiri hashtag ${detail.hashtags.join(' ')}` : ' beserta hashtag'}.`,
  ];
  return lines.filter(Boolean).join('\n\n');
};

type ReferenceRow = { asset: { name: string; file_url: string; thumbnail_url: string | null; media_type: string } | null };

/** Gambar yang dilampirkan bersama perintahnya: contoh gaya, logo, foto produk, dan referensi */
const attachmentsOf = (content: MarketingContent, detail: BriefDetail) => {
  const references = ((content.get('references') as ReferenceRow[] | undefined) ?? []).flatMap(({ asset }) => {
    const url = asset && (asset.media_type === 'video' ? asset.thumbnail_url : asset.file_url);
    return url ? [{ name: asset.name, url }] : [];
  });
  return [...detail.assets.map(({ kind, name, file_url }) => ({ name: name || kind, url: file_url })), ...references];
};

export const getManualBriefService = async (id: string, requester: Requester, t: Transaction) => {
  const content = await getContentByIdService(id, requester, t);
  assertWaiting(content);
  const brief = await findBriefById(content.brief_id!, t);
  if (!brief) throw new NotFoundError('Brief konten ini sudah dihapus');
  const context = await loadContext(content, brief);
  const detail = await describeBrief(brief, [context]);
  return { prompt: promptOf(context, detail), attachments: attachmentsOf(content, detail) };
};

export const submitManualContentService = async (
  id: string,
  input: { caption?: unknown },
  files: Express.Multer.File[],
  requester: Requester,
  t: Transaction
) => {
  const requested = await getContentByIdService(id, requester, t);
  assertWaiting(requested);
  if (files.length === 0) throw invalid('images', 'Pilih gambarnya dulu');
  assertImageCount(requested, files.length, 'images');
  const text = parseResultText(requested, input);
  const pictures = await fitUploads(files, canvasOf((requested.get('format') as NonNullable<FlexParamLike>).value_param));

  // dikunci: AI bisa mengambil alih konten ini selama gambarnya disiapkan
  const [content] = await lockContents([id], t);
  if (!content) throw new NotFoundError('Konten tidak ditemukan');
  assertWaiting(content);
  await saveFinishedResult(content, { pictures, ...text, maker: `Manual: ${requester.email}` }, t);
  if (!content.scheduled_at) await publishFromNow(id, t);
  return findContentById(id, t);
};
