import sequelize from '../../databases';
import type { InputImage } from '../../clients/middleware-ai';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { findAssetsByBriefId } from '../marketing-brief-assets/repository';
import { findBriefsByIds } from '../marketing-briefs/repository';
import type MarketingBrief from '../marketing-briefs/model';
import { recentIdeas } from './caption';
import { canvasOf, fitToCanvas } from './canvas';
import { loadContext, type GenerationContext } from './context';
import { postComparison } from './evaluation';
import type MarketingContent from './model';
import { upcomingMoments } from './moments';
import { findContentsForMakers, lockContents } from './repository';
import { assertImageCount, parseResultText, saveFinishedResult } from './result';
import { STORY_DELAY_MS } from './siblings';

/**
 * Konten yang gambarnya dibuat AI milik Owner lewat Luma MCP: AI itu mengambil daftar permintaannya beserta bahan
 * brief-nya, lalu mengirim gambar dan captionnya. Sesudah itu alurnya sama dengan konten buatan AI Luma.
 */

// seminggu konten di dua platform beserta Story-nya masih muat dalam satu daftar
const MAX_REQUESTS = 40;

const wibTime = (at: Date | null): string | null =>
  at && `${new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(at)} WIB`;

/** Konten berkelompok sama (platform lain dan Story-nya) memakai satu topik */
const topicGroup = (content: MarketingContent): string => {
  if (!content.schedule_id || !content.scheduled_at) return `${content.brief_id} ${content.created_by} ${content.scheduled_at?.toISOString() ?? 'segera'}`;
  const schedule = content.get('schedule') as { with_story: boolean } | null;
  const isFollowUp = content.media_type === 'story' && schedule?.with_story;
  return `${content.schedule_id} ${content.scheduled_at.getTime() - (isFollowUp ? STORY_DELAY_MS : 0)}`;
};

const describeContent = ({ content, platform, format, category, turnColor }: GenerationContext, group: number) => ({
  content_id: content.id,
  topic_group: group,
  platform,
  media_type: content.media_type,
  images: content.media_type === 'carousel' ? content.slide_count : 1,
  size: format,
  category: category && { name: category.value_param, direction: category.description },
  topic: content.prompt || null,
  background_turn: turnColor,
  publish_at: wibTime(content.scheduled_at),
  needs_caption: content.media_type !== 'story',
});

export const describeBrief = async (brief: MarketingBrief, contexts: GenerationContext[]) => {
  const [first] = contexts;
  const assets = (await findAssetsByBriefId(brief.id)).filter((asset) => asset.is_active);
  return {
    brief_id: brief.id,
    brand_name: brief.brand_name,
    description: brief.description,
    target_audience: brief.target_audience,
    brand_colors: brief.brand_colors,
    hashtags: brief.hashtags,
    notes: brief.notes,
    assets: assets.map(({ kind, name, file_url }) => ({ kind, name, file_url })),
    recent_topics: await recentIdeas(brief.id, first!.content.id),
    moments: upcomingMoments(first!.content.scheduled_at ?? new Date()),
    past_results: await postComparison(first!),
  };
};

/** Gambar yang perlu dilihat AI supaya hasilnya satu seri dengan postingan brand ini */
export interface RequestPicture extends InputImage {
  label: string;
}

const picturesOf = ({ brief, styleSamples, product, references }: GenerationContext): RequestPicture[] => [
  ...styleSamples.map((image, index) => ({ ...image, label: `${brief.brand_name}, contoh gaya ${index + 1}` })),
  ...(product.logo ? [{ ...product.logo, label: `${brief.brand_name}, logo asli` }] : []),
  ...references.map((image, index) => ({ ...image, label: `${brief.brand_name}, referensi ${index + 1}` })),
];

export const listContentRequests = async (owner_id: string) => {
  const contents = await findContentsForMakers(owner_id, MAX_REQUESTS);
  const briefs = await findBriefsByIds([...new Set(contents.flatMap((content) => content.brief_id ?? []))]);
  const groups = [...new Set(contents.map(topicGroup))];
  const requests = [];
  const pictures: RequestPicture[] = [];
  for (const brief of briefs) {
    const contexts: GenerationContext[] = [];
    for (const content of contents) if (content.brief_id === brief.id) contexts.push(await loadContext(content, brief));
    pictures.push(...picturesOf(contexts[0]!));
    requests.push({
      brief: await describeBrief(brief, contexts),
      contents: contexts.map((context) => describeContent(context, groups.indexOf(topicGroup(context.content)) + 1)),
    });
  }
  return { requests, pictures };
};

export interface ContentResult {
  images: Buffer[];
  caption?: unknown;
  topic?: unknown;
  maker: string;
}

const assertWaiting = (content: MarketingContent) => {
  if (content.status === 'queued' && content.mcp_connection_id) return;
  throw new ConflictError('Konten ini sudah tidak menunggu gambar', [
    { field: 'content_id', message: 'Hasilnya sudah masuk, dibatalkan, atau sudah diambil alih AI Luma. Lanjutkan permintaan lain.' },
  ]);
};

/** Ukuran gambar yang diminta konten ini. Konten milik usaha lain dianggap tidak ada */
export const findRequestedContent = async (id: string, owner_id: string) => {
  const content = (await findContentsForMakers(owner_id, MAX_REQUESTS)).find((row) => row.id === id);
  if (!content) throw new NotFoundError('Permintaan konten tidak ditemukan, atau sudah tidak menunggu gambar');
  return { content, canvas: canvasOf((content.get('format') as { value_param: string }).value_param) };
};

/** Hasil dari AI milik Owner */
export const submitContentResult = async (id: string, owner_id: string, { images, maker, ...input }: ContentResult) => {
  const { content: requested, canvas } = await findRequestedContent(id, owner_id);
  assertImageCount(requested, images.length, 'svgs');
  const text = parseResultText(requested, input);
  if (!text.topic) throw invalid('topic', 'Tulis topik kontennya dalam 1-2 kalimat');
  const pictures: Buffer[] = [];
  for (const image of images) pictures.push(await fitToCanvas(image, canvas));

  return sequelize.transaction(async (t) => {
    // dikunci: AI Luma bisa mengambil alih konten ini selama gambarnya dikirim
    const [content] = await lockContents([id], t);
    if (!content) throw new NotFoundError('Konten tidak ditemukan');
    assertWaiting(content);
    await saveFinishedResult(content, { pictures, ...text, maker }, t);
  });
};
