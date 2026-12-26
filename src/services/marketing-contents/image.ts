import { chatCompletion, editImage, generateImage, type ChatContentPart, type InputImage } from '../../clients/middleware-ai';
import { AppError } from '../../utils/app-error';
import {
  aspectLabel,
  briefSummary,
  errorMessage,
  evaluationNote,
  productInputs,
  requestSummary,
  toImagePart,
  type GeneratedContent,
  type GenerationContext,
  type MiddlewareAuth,
  type ProductAssets,
} from './context';
import { imageProblems } from './image-review';
import { STYLE_SAMPLE_INSTRUCTIONS, styleSampleNote } from './style-samples';
import { ratioProblem } from '../../utils/image-size';
import { parseJsonObject } from '../../utils/parse-json';
import logger from '../../config/logger';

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

// teks di gambar: sedikit dan hanya fakta dari permintaan bisnis atau brief
const COPY_RULES =
  'COPY: one headline of at most 6 words that gives the customer a reason to stop scrolling, at most two short supporting lines, and the brand name. When the request mentions a price, discount or end date, show it exactly as given and make the offer the second most visible text. Never invent prices, discounts, dates, awards, ratings, addresses or phone numbers. In image_prompt, list every text exactly once in double quotes and say that no other text may appear.';

const SCENE_RULES =
  'SCENE: one clear focal point (the product), readable at phone size, strong contrast between text and background, and nothing important within 6% of the edges. Props must make sense for the product and look used naturally: no empty plates or bowls around food, no duplicate of the product, no deformed hands.';

const TIKTOK_SAFE_AREA =
  'TikTok covers part of the canvas with its own buttons and caption: keep all text and the product out of the top 10%, the bottom 20% and the right 12%; only background may continue there.';

const STORY_SAFE_AREA =
  'This is an Instagram/Facebook Story: the app covers the top and bottom with its own interface. Keep all text and the product out of the top 14% and the bottom 20%; only background may continue there.';

// logo dan segel resmi yang dikarang AI bisa menyesatkan pembeli
const NO_INVENTED_MARKS =
  'No invented logo, brand icon, certification seal or award badge; a claim such as "Halal" is an ordinary word without an icon.';

// perintah yang panjang dan penuh larangan membuat Gemini diam atau hanya membalas teks
const SHORT_PROMPT =
  'LENGTH: each image prompt is at most 110 words in plain sentences: background, main object, texts with their place, decorations. At most 5 texts per image, together at most 25 words. Say what to draw; do not repeat the rules above or list things to avoid.';

// gambar yang masih bermasalah dibuat ulang satu kali; lebih dari itu hanya menghabiskan kuota gambar
const MAX_IMAGE_ATTEMPTS = 2;

// batas lampiran /v1/images/edits di middleware; yang dikurangi contoh gaya, bukan foto produk atau logo
const MAX_INPUT_IMAGES = 6;

// perancang melihat semua contoh gaya; pembuat gambar cukup satu, dan slide berikutnya cukup meniru slide pertama
const styleSampleLimit = (materialCount: number, hasSetSample: boolean): number =>
  hasSetSample ? 0 : Math.min(1, MAX_INPUT_IMAGES - materialCount);

interface ImagePlan {
  style_notes: string | null;
  image_prompt: string;
}

const singleImageTask =
  'Respond with JSON only, no other text: {"style_notes": "<the reference editing style in 3-6 short bullet sentences, without colors; null if no references>", "image_prompt": "<one detailed English prompt for the image generator that recreates that editing style with the brand palette (colors named in words such as deep red, never as hex codes, which the generator would print), the product, and the requested message>"}';

const imageInstructions = (context: GenerationContext, task: string): string => {
  const { content, brief, format, platform, references, product, styleSamples, turnColor } = context;
  const palette = content.brand_colors.join(', ');
  const hasProduct = product.photos.length > 0;
  return [
    'You are an art director preparing a prompt for an AI image generator (GPT Image) that creates social media promo images.',
    references.length > 0
      ? 'The attached images are STYLE REFERENCES. Study only their editing style: layout and composition, typography style (weight, size hierarchy, placement, casing), graphic effects (shadows, gradients, blur, glow, grain, borders, masks), decorative elements (shapes, lines, stickers, icons, frames) and photo treatment. Do NOT describe or reuse their colors, brand names, logos, products or wording.'
      : styleSamples.length === 0
        ? 'There are no style references: choose a clean, modern promotional layout that suits the brand.'
        : null,
    styleSamples.length > 0 ? STYLE_SAMPLE_INSTRUCTIONS : null,
    `COLORS: the background, typography and decorations must use ONLY this brand palette: ${palette}. Never use the colors of the reference images. Neutral white/black/grey may support the palette. The palette is an instruction only: never draw color swatches, palette circles or hex codes in the image.`,
    `Canvas: ${aspectLabel(format)} for ${platform}. Any text in the image must be short, in Indonesian, and spelled exactly.`,
    COPY_RULES,
    SHORT_PROMPT,
    SCENE_RULES,
    platform.trim().toLowerCase() === 'tiktok' ? TIKTOK_SAFE_AREA : null,
    content.media_type === 'story' ? STORY_SAFE_AREA : null,
    hasProduct
      ? 'The business also attached its REAL PRODUCT PHOTOS' +
        (product.logo ? ' and its REAL LOGO' : '') +
        '. The image generator receives these same files and must show the product exactly as photographed. In image_prompt, refer to it as "the product from the attached product photo" and describe only its placement (position, scale, angle, surface, lighting, shadow), never its redesign: do not change its shape, colors, label text, logo or packaging. The product keeps its own real colors even if they differ from the brand palette.'
      : 'The product/brand is described below. The image generator cannot see any photo, so describe the product visually from the description.',
    product.logo && !hasProduct ? 'The business attached its REAL LOGO; the image generator receives it and must place it unchanged.' : null,
    briefSummary(brief),
    brief.target_audience && `Target audience (let it guide the mood and the setting, never write it in the image): ${brief.target_audience}`,
    brief.notes &&
      `Brand notes for the AI. These are RULES to follow, not text to print: never copy their wording into the image. Something that must be mentioned becomes natural customer-facing copy (a note "wajib menyebut halal" becomes "Halal", never "Wajib halal"): ${brief.notes}`,
    turnColor && `BACKGROUND TURN: only when the brand notes ask for background colors to alternate between posts, the background of this whole post is ${turnColor}.`,
    `Request from the business: ${content.prompt}`,
    evaluationNote(context),
    task,
  ]
    .filter(Boolean)
    .join('\n\n');
};

/** Rancangan dari model chat; task menentukan bentuk jawabannya (satu gambar atau beberapa slide) */
export const askArtDirector = async (auth: MiddlewareAuth, context: GenerationContext, task: string) => {
  const { content, references, product, styleSamples } = context;
  // gambar diberi label supaya model tahu mana referensi gaya dan mana produk asli
  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang gambar ${requestSummary(context)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya editing:' }, ...references.map(toImagePart));
  if (styleSamples.length > 0) parts.push({ type: 'text', text: 'Contoh gaya brand:' }, ...styleSamples.map(toImagePart));
  if (product.photos.length > 0) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));
  if (product.logo) parts.push({ type: 'text', text: 'Logo asli:' }, toImagePart(product.logo));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: imageInstructions(context, task) },
      { role: 'user', content: parts },
    ],
    // gambarnya dibuat di langkah berikut: tool generate_image middleware tidak ditawarkan di sini
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );

  const plan = parseJsonObject(answer) ?? {};
  const styleNotes = typeof plan['style_notes'] === 'string' ? plan['style_notes'].trim() || null : null;
  return { plan, style_notes: references.length > 0 ? styleNotes : null };
};

/** Warna brand, keaslian produk/logo, dan rasio ditegaskan lagi di akhir prompt, supaya tidak tertimpa gaya referensi */
export const finishImagePrompt = ({ content, format, product }: GenerationContext, imagePrompt: string): string =>
  [
    imagePrompt.trim(),
    `Brand colors: ${content.brand_colors.join(', ')}. Never print these codes or color swatches.`,
    authenticityRules(product),
    NO_INVENTED_MARKS,
    `Aspect ratio ${aspectLabel(format)}, full canvas, no app interface elements.`,
  ]
    .filter(Boolean)
    .join('\n\n');

const planImage = async (auth: MiddlewareAuth, context: GenerationContext): Promise<ImagePlan> => {
  const { plan, style_notes } = await askArtDirector(auth, context, singleImageTask);
  const imagePrompt = typeof plan['image_prompt'] === 'string' ? plan['image_prompt'].trim() : '';
  if (!imagePrompt) throw new AppError('AI tidak berhasil menyusun rancangan gambar, silakan buat ulang', 502);
  return { style_notes, image_prompt: finishImagePrompt(context, imagePrompt) };
};

// aturan keaslian untuk pembuat gambar; urutan lampiran sama dengan productInputs
const authenticityRules = (product: ProductAssets): string | null => {
  const photoCount = product.photos.length;
  if (photoCount === 0 && !product.logo) return null;
  const order = [
    photoCount > 0 && `${photoCount === 1 ? 'the first image is' : `the first ${photoCount} images are`} the real product photo${photoCount > 1 ? 's' : ''}`,
    product.logo && `image number ${photoCount + 1} is the real brand logo`,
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

type ImageMedia = Awaited<ReturnType<typeof generateImage>>;

/** Slide carousel: rancangannya menjadi patokan pemeriksaan; setSample = slide pertama sebagai contoh gaya */
export interface SlideOptions {
  plan: string;
  setSample: { image: InputImage; note: string } | null;
}

/** Gambar dibuat lalu diperiksa; yang bermasalah dibuat ulang dengan catatan perbaikan, dan yang paling sedikit masalahnya dipakai */
export const createReviewedImage = async (
  auth: MiddlewareAuth,
  context: GenerationContext,
  prompt: string,
  slide?: SlideOptions
): Promise<ImageMedia> => {
  const materials = productInputs(context.product);
  const sample = slide?.setSample ?? null;
  // dengan gambar bahan, middleware memakai size sebagai rasio persis; tanpa bahan, hanya ukuran GPT Image yang diterima
  const create = (text: string, withSamples: boolean): Promise<ImageMedia> => {
    const setSample = withSamples ? sample : null;
    const styles = withSamples ? context.styleSamples.slice(0, styleSampleLimit(materials.length, setSample !== null)) : [];
    const inputs = [...materials, ...styles, ...(setSample ? [setSample.image] : [])];
    // AI_IMAGE_MODEL kosong: middleware memilih model gambar akun bisnis
    const request = {
      prompt: [text, styleSampleNote(styles, materials.length), setSample?.note].filter(Boolean).join('\n\n'),
      size: inputs.length > 0 ? context.format : imageSizeFor(context.format),
      alt: requestSummary(context),
      model: process.env.AI_IMAGE_MODEL?.trim() || undefined,
    };
    return inputs.length > 0 ? editImage(auth, { ...request, images: inputs }) : generateImage(auth, request);
  };

  const review = async (image: ImageMedia) => {
    const problems = await imageProblems(auth, context, image, slide?.plan);
    return { image, problems, wrongRatio: ratioProblem(image.buffer, context.format) !== null };
  };

  let best = await review(await create(prompt, true));
  for (let attempt = 2; attempt <= MAX_IMAGE_ATTEMPTS && best.problems.length > 0; attempt += 1) {
    logger.info(`[content-generation] gambar konten ${context.content.id} dibuat ulang: ${best.problems.join('; ')}`);
    try {
      // sebagian model meniru rasio bawaannya bila diberi gambar contoh; tanpa contoh, ukuran yang diminta diikuti
      const next = await review(
        await create(
          `${prompt}\n\nA previous version had these problems, make sure they do not happen again: ${best.problems.join('; ')}.`,
          !best.wrongRatio
        )
      );
      // rasio salah menyisakan bidang kosong di kanvas, jadi lebih berat daripada masalah lain
      const better = next.wrongRatio === best.wrongRatio ? next.problems.length < best.problems.length : best.wrongRatio;
      if (better) best = next;
    } catch (err) {
      // gambar pertama tetap bisa ditinjau pemilik
      logger.warn(`[content-generation] gambar konten ${context.content.id} gagal dibuat ulang: ${errorMessage(err)}`);
      break;
    }
  }
  return best.image;
};

/** Gambar konten: rancangan dari model chat, lalu dibuat dari teks atau dari foto produk & logo asli */
export const makeImage = async (auth: MiddlewareAuth, context: GenerationContext): Promise<Omit<GeneratedContent, 'caption'>> => {
  const plan = await planImage(auth, context);
  const image = await createReviewedImage(auth, context, plan.image_prompt);
  return {
    style_notes: plan.style_notes,
    prompt: plan.image_prompt,
    media: { ...image, extension: EXTENSION_BY_MIME[image.mimeType] ?? '.png' },
    thumbnail: null,
  };
};
