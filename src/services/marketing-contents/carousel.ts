import sequelize from '../../databases';
import { AppError } from '../../utils/app-error';
import { uploadDocumentService, readDocumentFile } from '../documents/service';
import { canvasOf, fitToCanvas } from './canvas';
import { errorMessage, generatedFile, SYSTEM_FILE, type GeneratedContent, type GenerationContext, type MiddlewareAuth } from './context';
import { askArtDirector, createReviewedImage, finishImagePrompt } from './image';
import { MARKETING_CONTENT_FILE_REF_TYPE, type ContentSlide } from './model';
import { updateContent } from './repository';

const carouselTask = (count: number): string =>
  [
    `This post is a CAROUSEL of exactly ${count} images that people swipe through in order. Every rule above applies to each image separately.`,
    'STORY: image 1 makes people stop and want to swipe; the images between explain one point each, in a logical order; the last image is a clear call to action. Never repeat the same headline or scene.',
    'CONSISTENCY: unless the brand notes ask for different colors per slide, choose ONE background color for the whole carousel and name that same color in every prompt, even when the samples or the brand have several. Describe the same background treatment, typography, decorations and margins in every prompt, so the images look like one set. Do not write slide numbers.',
    'LOGO: when the business attached its real logo, only the last image shows it. Never mention a logo in the other prompts.',
    'SHAPES: never ask for an empty button, label or text box. Every such shape holds one of the listed texts; if there is no text for it, leave the shape out. Illustrated screens and cards show icons only, no words and no numbers.',
    `Respond with JSON only, no other text: {"style_notes": "<the reference editing style in 3-6 short bullet sentences, without colors; null if no references>", "image_prompts": [<exactly ${count} strings, one detailed English prompt per image, each complete on its own, with colors named in words and never as hex codes>]}`,
  ].join('\n\n');

const SAME_SET =
  'After the files above, one more image is attached: image 1 of the same carousel. Use its background color unless the instructions above name another one, and match its background treatment, typography, decorations and margins, but do not copy its text, its layout or its scene.';

/** Logo asli hanya menutup slide terakhir; slide lain tidak menerima filenya, supaya pembuat gambar tidak menempelkannya */
const slideContext = (context: GenerationContext, index: number, count: number): GenerationContext =>
  index === count - 1 ? context : { ...context, product: { ...context.product, logo: null } };

const saveSlides = async ({ content }: GenerationContext, slides: ContentSlide[]): Promise<void> => {
  content.slides = slides;
  await updateContent(content.id, { slides, updated_by: 'system' });
};

// rancangan dibuat sekali; Lanjutkan memakai rancangan yang sama
const ensurePlan = async (auth: MiddlewareAuth, context: GenerationContext): Promise<void> => {
  const { content } = context;
  if (content.slides.length > 0) return;
  const count = content.slide_count ?? 0;
  const { style_notes, plan } = await askArtDirector(auth, context, carouselTask(count));
  const prompts = (Array.isArray(plan['image_prompts']) ? plan['image_prompts'] : [])
    .filter((prompt): prompt is string => typeof prompt === 'string' && prompt.trim() !== '')
    .slice(0, count);
  if (prompts.length < count) throw new AppError('AI tidak berhasil menyusun rancangan slide, silakan buat ulang', 502);
  content.style_notes = style_notes;
  await updateContent(content.id, { style_notes, updated_by: 'system' });
  await saveSlides(context, prompts.map((prompt, index) => ({ prompt: finishImagePrompt(slideContext(context, index, count), prompt), file_id: null, url: null })));
};

const makeSlide = async (auth: MiddlewareAuth, context: GenerationContext, index: number, first: Buffer | null) => {
  const { content } = context;
  const prompt = content.slides[index]!.prompt ?? '';
  const image = await createReviewedImage(auth, slideContext(context, index, content.slides.length), prompt, {
    plan: prompt,
    setSample: first && { image: { buffer: first, mimeType: 'image/jpeg' }, note: SAME_SET },
  });
  const buffer = await fitToCanvas(image.buffer, canvasOf(context.format));
  await sequelize.transaction(async (t) => {
    const document = await uploadDocumentService(
      generatedFile(`slide-${index + 1}-${content.id}.jpg`, 'image/jpeg', buffer),
      { ...SYSTEM_FILE, user_id: content.user_id, ref_id: content.id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
      t
    );
    const slides = content.slides.map((slide, position) =>
      position === index ? { ...slide, file_id: document.id, url: document.file_url } : slide
    );
    await updateContent(content.id, { slides, image_model: image.model, updated_by: 'system' }, t);
    content.slides = slides;
  });
  return { buffer, model: image.model };
};

/**
 * Konten slide: semua slide dirancang sekaligus supaya ceritanya nyambung, lalu gambarnya dibuat satu per satu dan
 * langsung disimpan. Bila kuota gambar habis di tengah jalan, slide yang sudah jadi tidak hilang.
 */
export const makeCarousel = async (auth: MiddlewareAuth, context: GenerationContext): Promise<Omit<GeneratedContent, 'caption'>> => {
  const { content } = context;
  await ensurePlan(auth, context);
  let model = content.image_model;
  let first: Buffer | null = null;
  for (let index = 0; index < content.slides.length; index += 1) {
    const { url } = content.slides[index]!;
    let buffer = url ? readDocumentFile(url) : null;
    if (!buffer) {
      try {
        ({ buffer, model } = await makeSlide(auth, context, index, first));
      } catch (err) {
        throw new AppError(
          `Slide ${index + 1} gagal dibuat: ${errorMessage(err)}. Slide yang sudah jadi tetap tersimpan; klik Lanjutkan untuk membuat sisanya.`,
          502
        );
      }
    }
    first ??= buffer;
  }
  return {
    style_notes: content.style_notes,
    prompt: content.slides.map((slide, index) => `Slide ${index + 1}: ${slide.prompt ?? ''}`).join('\n\n'),
    media: { buffer: first!, mimeType: 'image/jpeg', model, extension: '.jpg' },
    thumbnail: null,
  };
};
