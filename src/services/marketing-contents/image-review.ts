import { chatCompletion, type ChatContentPart, type InputImage } from '../../clients/middleware-ai';
import logger from '../../config/logger';
import { ratioProblem } from '../../utils/image-size';
import { parseJsonObject } from '../../utils/parse-json';
import { errorMessage, requestSummary, toImagePart, type GenerationContext, type MiddlewareAuth } from './context';

const MAX_PROBLEMS = 5;

const reviewInstructions = ({ content, brief, product }: GenerationContext): string =>
  [
    'You check an AI-generated social media promo image before the business owner sees it. Report only clear, visible problems a customer would notice, never matters of taste.',
    [
      'Problems to report:',
      '- misspelled, garbled, repeated or cut-off text;',
      '- a price, discount, date or claim that differs from the request, or that neither the request nor the brand information mentions;',
      '- instructions printed as text (for example "Wajib halal", hex codes, "headline");',
      '- an official-looking certification seal (halal logo, BPOM, SNI), or an invented logo;',
      product.photos.length > 0 && '- the product differs clearly from the real product photo (other food, shape, packaging or label);',
      '- deformed hands or objects, or text that is hard to read against the background.',
    ]
      .filter(Boolean)
      .join('\n'),
    `Brand: ${brief.brand_name}. ${brief.description ?? ''}`,
    brief.notes && `Brand rules: ${brief.notes}`,
    `Request from the business: ${content.prompt}`,
    product.logo && 'The business has a real logo (attached): that logo is allowed.',
    'Respond with JSON only: {"problems": ["<short English description>"]}. Use an empty list when the image is fine.',
  ]
    .filter(Boolean)
    .join('\n\n');

const visualProblems = async (auth: MiddlewareAuth, context: GenerationContext, image: InputImage): Promise<string[]> => {
  const { content, product } = context;
  const parts: ChatContentPart[] = [
    { type: 'text', text: `Periksa gambar ${requestSummary(context)}` },
    { type: 'text', text: 'Gambar yang diperiksa:' },
    toImagePart(image),
  ];
  if (product.photos.length > 0) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));
  if (product.logo) parts.push({ type: 'text', text: 'Logo asli:' }, toImagePart(product.logo));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: reviewInstructions(context) },
      { role: 'user', content: parts },
    ],
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );
  const problems = parseJsonObject(answer)?.['problems'];
  if (!Array.isArray(problems)) return [];
  return problems.filter((problem): problem is string => typeof problem === 'string' && problem.trim() !== '').slice(0, MAX_PROBLEMS);
};

/** Masalah yang terlihat di gambar buatan AI; kosong berarti layak ditinjau pemilik */
export const imageProblems = async (auth: MiddlewareAuth, context: GenerationContext, image: InputImage): Promise<string[]> => {
  const ratio = ratioProblem(image.buffer, context.format);
  try {
    return [...(ratio ? [ratio] : []), ...(await visualProblems(auth, context, image))];
  } catch (err) {
    // pemeriksaan hanya pelengkap: gambar yang sudah jadi tidak boleh hilang karenanya
    logger.warn(`[content-generation] gambar konten ${context.content.id} tidak bisa diperiksa: ${errorMessage(err)}`);
    return ratio ? [ratio] : [];
  }
};
