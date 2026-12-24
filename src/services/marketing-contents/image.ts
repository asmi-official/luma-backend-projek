import { chatCompletion, editImage, generateImage, type ChatContentPart } from '../../clients/middleware-ai';
import { AppError } from '../../utils/app-error';
import {
  aspectLabel,
  briefSummary,
  productInputs,
  requestSummary,
  toImagePart,
  type GeneratedContent,
  type GenerationContext,
  type MiddlewareAuth,
  type ProductAssets,
} from './context';
import { parseJsonObject } from '../../utils/parse-json';

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

// ukuran yang didukung model gambar GPT Image: persegi, potret, atau lanskap
const imageSizeFor = (format: string): string => {
  const [width, height] = format.split('x').map(Number);
  if (!width || !height || width === height) return '1024x1024';
  return height > width ? '1024x1536' : '1536x1024';
};

interface ImagePlan {
  style_notes: string | null;
  image_prompt: string;
}

const imageInstructions = ({ content, brief, format, platform, references, product }: GenerationContext): string => {
  const palette = content.brand_colors.join(', ');
  const hasProduct = product.photos.length > 0;
  return [
    'You are an art director preparing a prompt for an AI image generator (GPT Image) that creates social media promo images.',
    references.length > 0
      ? 'The attached images are STYLE REFERENCES. Study only their editing style: layout and composition, typography style (weight, size hierarchy, placement, casing), graphic effects (shadows, gradients, blur, glow, grain, borders, masks), decorative elements (shapes, lines, stickers, icons, frames) and photo treatment. Do NOT describe or reuse their colors, brand names, logos, products or wording.'
      : 'There are no style references: choose a clean, modern promotional layout that suits the brand.',
    `COLORS: the background, typography and decorations must use ONLY this brand palette: ${palette}. Never use the colors of the reference images. Neutral white/black/grey may support the palette. The palette is an instruction only: never draw color swatches, palette circles or hex codes in the image.`,
    `Canvas: ${aspectLabel(format)} for ${platform}. Any text in the image must be short, in Indonesian, and spelled exactly.`,
    hasProduct
      ? 'The business also attached its REAL PRODUCT PHOTOS' +
        (product.logo ? ' and its REAL LOGO' : '') +
        '. The image generator receives these same files and must show the product exactly as photographed. In image_prompt, refer to it as "the product from the attached product photo" and describe only its placement (position, scale, angle, surface, lighting, shadow), never its redesign: do not change its shape, colors, label text, logo or packaging. The product keeps its own real colors even if they differ from the brand palette.'
      : 'The product/brand is described below. The image generator cannot see any photo, so describe the product visually from the description.',
    product.logo && !hasProduct ? 'The business attached its REAL LOGO; the image generator receives it and must place it unchanged.' : null,
    briefSummary(brief),
    brief.notes && `Brand notes for the AI (apply only what concerns the image): ${brief.notes}`,
    `Request from the business: ${content.prompt}`,
    'Respond with JSON only, no other text: {"style_notes": "<the reference editing style in 3-6 short bullet sentences, without colors; null if no references>", "image_prompt": "<one detailed English prompt for the image generator that recreates that editing style with the brand palette (hex codes), the product, and the requested message>"}',
  ]
    .filter(Boolean)
    .join('\n\n');
};

const planImage = async (auth: MiddlewareAuth, context: GenerationContext): Promise<ImagePlan> => {
  const { content, format, references, product } = context;
  // gambar diberi label supaya model tahu mana referensi gaya dan mana produk asli
  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang gambar ${requestSummary(context)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya editing:' }, ...references.map(toImagePart));
  if (product.photos.length > 0) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));
  if (product.logo) parts.push({ type: 'text', text: 'Logo asli:' }, toImagePart(product.logo));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: imageInstructions(context) },
      { role: 'user', content: parts },
    ],
    // gambarnya dibuat di langkah berikut: tool generate_image middleware tidak ditawarkan di sini
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );

  const plan = parseJsonObject(answer);
  const imagePrompt = typeof plan?.['image_prompt'] === 'string' ? plan['image_prompt'].trim() : '';
  if (!imagePrompt) throw new AppError('AI tidak berhasil menyusun rancangan gambar, silakan buat ulang', 502);
  const styleNotes = typeof plan?.['style_notes'] === 'string' ? plan['style_notes'].trim() || null : null;

  // warna brand, keaslian produk/logo, dan rasio ditegaskan lagi di akhir prompt, supaya tidak tertimpa gaya referensi
  return {
    style_notes: references.length > 0 ? styleNotes : null,
    image_prompt: [
      imagePrompt,
      `Color the background, typography and decorations only with these brand colors: ${content.brand_colors.join(', ')}. Do not show color swatches, palette samples or hex codes anywhere in the image.`,
      authenticityRules(product),
      `Image aspect ratio: ${aspectLabel(format)}. Do not draw app interface elements (icons, buttons, like/share symbols).`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
};

// aturan keaslian untuk pembuat gambar; urutan lampiran sama dengan productInputs
const authenticityRules = (product: ProductAssets): string | null => {
  const photoCount = product.photos.length;
  if (photoCount === 0 && !product.logo) return null;
  const order = [
    photoCount > 0 && `${photoCount === 1 ? 'the first image is' : `the first ${photoCount} images are`} the real product photo${photoCount > 1 ? 's' : ''}`,
    product.logo && `the ${photoCount > 0 ? 'last' : 'attached'} image is the real brand logo`,
  ]
    .filter(Boolean)
    .join('; ');
  return [
    `Attached images: ${order}.`,
    photoCount > 0 &&
      'Use the product EXACTLY as it appears in the photo: same shape, proportions, colors, materials, cap, packaging, label text and logo. Do not redraw, restyle, recolor, simplify, add or remove anything on the product. Only integrate it into the scene with natural lighting, reflections and shadow. The product keeps its own real colors.',
    product.logo &&
      'Place the attached logo exactly as provided (same letters, shapes and colors), at a modest size in a clean area of the design. Do not redraw, retype or alter the logo.',
  ]
    .filter(Boolean)
    .join(' ');
};

/** Gambar konten: rancangan dari model chat, lalu dibuat dari teks atau dari foto produk & logo asli */
export const makeImage = async (auth: MiddlewareAuth, context: GenerationContext): Promise<Omit<GeneratedContent, 'caption'>> => {
  const plan = await planImage(auth, context);
  // AI_IMAGE_MODEL kosong: middleware memilih model gambar akun bisnis
  const request = {
    prompt: plan.image_prompt,
    size: imageSizeFor(context.format),
    alt: requestSummary(context),
    model: process.env.AI_IMAGE_MODEL?.trim() || undefined,
  };
  const inputs = productInputs(context.product);
  const image = inputs.length > 0 ? await editImage(auth, { ...request, images: inputs }) : await generateImage(auth, request);
  return {
    style_notes: plan.style_notes,
    prompt: plan.image_prompt,
    media: { ...image, extension: EXTENSION_BY_MIME[image.mimeType] ?? '.png' },
    thumbnail: null,
  };
};
