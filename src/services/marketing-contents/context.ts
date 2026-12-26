import path from 'path';
import logger from '../../config/logger';
import type { ChatContentPart, InputImage } from '../../clients/middleware-ai';
import { AppError } from '../../utils/app-error';
import { findAssetsByBriefId } from '../marketing-brief-assets/repository';
import type MarketingBriefAsset from '../marketing-brief-assets/model';
import type MarketingBrief from '../marketing-briefs/model';
import { readDocumentFile } from '../documents/service';
import type MarketingContent from './model';
import { countPostsBefore } from './repository';

// gambar referensi/produk lebih besar dari ini dilewati (dikirim sebagai base64 di body chat, batas middleware 20 MB)
const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;

// foto produk dari brief yang dikirim sebagai bahan gambar (urut posisi di brief)
const MAX_PRODUCT_PHOTOS = 3;
// cukup untuk memperlihatkan kesamaannya; lebih banyak hanya memperbesar setiap permintaan gambar
const MAX_STYLE_SAMPLES = 3;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

type ContentReference = { asset?: { name: string; media_type: string; file_url: string; thumbnail_url: string | null } | null };
export type FlexParamLike = { value_param: string; description: string | null } | null;

export const aspectLabel = (format: string): string => {
  const [width, height] = format.split('x').map(Number);
  if (!width || !height) return 'square 1:1';
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor} (${width}x${height}px)`;
};

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

// file gambar dari disk; null bila tidak ada, bukan gambar, atau > 5 MB
const readImageFile = (fileUrl: string, label: string): InputImage | null => {
  const mimeType = MIME_BY_EXTENSION[path.extname(fileUrl.split('?')[0] ?? '').toLowerCase()];
  const buffer = mimeType ? readDocumentFile(fileUrl) : null;
  if (!mimeType || !buffer || buffer.length > MAX_REFERENCE_BYTES) {
    logger.warn(`[content-generation] ${label} dilewati (file tidak ada, bukan gambar, atau > 5 MB)`);
    return null;
  }
  return { buffer, mimeType };
};

export const toImagePart = (image: InputImage): ChatContentPart => ({
  type: 'image_url',
  image_url: { url: `data:${image.mimeType};base64,${image.buffer.toString('base64')}` },
});

// gambar referensi gaya; video memakai frame pratinjaunya
const referenceImages = (references: ContentReference[]): InputImage[] => {
  const images: InputImage[] = [];
  for (const reference of references) {
    const asset = reference.asset;
    if (!asset) continue;
    const url = asset.media_type === 'video' ? asset.thumbnail_url : asset.file_url;
    const image = url ? readImageFile(url, `referensi ${asset.name}`) : null;
    if (image) images.push(image);
  }
  return images;
};

/** Foto produk & logo asli dari brief: bahan gambar yang harus tampil apa adanya */
export interface ProductAssets {
  /** nama produk di foto, urutannya sama dengan photos */
  names: string[];
  photos: InputImage[];
  logo: InputImage | null;
}

const productAssets = (assets: MarketingBriefAsset[]): ProductAssets => {
  const products = assets
    .filter((asset) => asset.kind === 'foto_produk')
    .flatMap((asset) => {
      const image = readImageFile(asset.file_url, `foto produk ${asset.name ?? asset.id}`);
      return image ? [{ name: asset.name ?? '', image }] : [];
    })
    .slice(0, MAX_PRODUCT_PHOTOS);
  const logoAsset = assets.find((asset) => asset.kind === 'logo');
  const logo = logoAsset ? readImageFile(logoAsset.file_url, `logo ${logoAsset.name ?? logoAsset.id}`) : null;
  return { names: products.map(({ name }) => name).filter(Boolean), photos: products.map(({ image }) => image), logo };
};

const styleSamples = (assets: MarketingBriefAsset[]): InputImage[] =>
  assets
    .filter((asset) => asset.kind === 'contoh_gaya')
    .flatMap((asset) => readImageFile(asset.file_url, `contoh gaya ${asset.name ?? asset.id}`) ?? [])
    .slice(0, MAX_STYLE_SAMPLES);

// urutan gambar bahan sama dengan yang dikirim ke pembuat gambar: foto produk dulu, logo terakhir
export const productInputs = (product: ProductAssets): InputImage[] => [...product.photos, ...(product.logo ? [product.logo] : [])];

/** Semua bahan untuk membuat satu konten, dibaca sekali di awal */
export interface GenerationContext {
  content: MarketingContent;
  brief: MarketingBrief;
  format: string;
  platform: string;
  category: FlexParamLike;
  references: InputImage[];
  product: ProductAssets;
  styleSamples: InputImage[];
  /** giliran warna latar postingan ini, dipakai hanya bila catatan brief meminta warnanya bergantian */
  turnColor: string | null;
}

/** Dihitung Luma, bukan dipilih AI: AI tidak tahu warna yang dipakai postingan sebelumnya */
const turnColorOf = async (content: MarketingContent): Promise<string | null> => {
  const colors = content.brand_colors;
  return colors.length > 1 ? colors[(await countPostsBefore(content)) % colors.length]! : null;
};

export const loadContext = async (content: MarketingContent, brief: MarketingBrief): Promise<GenerationContext> => {
  const assets = (await findAssetsByBriefId(brief.id)).filter((asset) => asset.is_active);
  return {
    content,
    brief,
    format: (content.get('format') as FlexParamLike)?.value_param ?? '1080x1080',
    platform: (content.get('platform') as FlexParamLike)?.value_param ?? 'media sosial',
    category: content.get('category') as FlexParamLike,
    references: referenceImages((content.get('references') as ContentReference[] | undefined) ?? []),
    product: productAssets(assets),
    styleSamples: styleSamples(assets),
    turnColor: await turnColorOf(content),
  };
};

/** Kunci middleware milik bisnis pemilik konten */
export interface MiddlewareAuth {
  apiKey: string;
}

/** Hasil pembuatan satu konten, gambar maupun video */
export interface GeneratedContent {
  style_notes: string | null;
  prompt: string;
  media: { buffer: Buffer; mimeType: string; model: string | null; extension: string };
  thumbnail: Buffer | null;
  caption: string | null; // Story tidak punya caption
}

// permintaan bisnis dalam satu kalimat: teks user di chat & keterangan gambar di Galeri middleware
export const requestSummary = ({ content, brief, platform }: GenerationContext): string =>
  `konten ${platform} untuk brand ${brief.brand_name}: ${content.prompt}`;

/** Pelajaran dari hasil postingan sebelumnya; permintaan bisnis dan aturan brand tetap di atasnya */
export const evaluationNote = ({ content }: GenerationContext): string | null =>
  content.evaluation &&
  `Pelajaran dari hasil postingan sebelumnya (terapkan bila cocok dengan permintaan dan catatan brand; jangan menulis angka atau kalimatnya di konten):\n${content.evaluation}`;

export const briefSummary = (brief: MarketingBrief): string =>
  [
    `Brand: ${brief.brand_name}`,
    brief.description && `Description: ${brief.description}`,
  ]
    .filter(Boolean)
    .join('\n');

// pesan error yang bisa dibaca pemilik bisnis
export const errorMessage = (err: unknown): string => {
  if (err instanceof AppError) return err.errors?.[0]?.message ?? err.message;
  return err instanceof Error ? err.message : 'Terjadi kesalahan saat membuat konten';
};

/** File buatan AI dalam bentuk yang diterima documents service */
export const generatedFile = (originalname: string, mimetype: string, buffer: Buffer): Express.Multer.File =>
  ({ originalname, mimetype, buffer, size: buffer.length }) as Express.Multer.File;

export const SYSTEM_FILE = { created_by: 'system', updated_by: 'system' };
