import path from 'path';
import { Op } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import {
  chatCompletion,
  editImage,
  generateImage,
  generateVideoClip,
  type ChatContentPart,
  type InputImage,
} from '../../clients/middleware-ai';
import { joinVideoClips, videoThumbnail } from '../marketing-publications/video';
import { withBusinessMiddleware } from '../ai-connector/service';
import { findBriefById } from '../marketing-briefs/repository';
import { findAssetsByBriefId } from '../marketing-brief-assets/repository';
import { readDocumentFile, uploadDocumentService, deleteDocumentService } from '../documents/service';
import { findContentById, updateContent } from './repository';
import { contentNeedsApproval, countActivePublicationsForContent } from '../marketing-publications/repository';
import MarketingContent, { MARKETING_CONTENT_FILE_REF_TYPE, VIDEO_CLIP_SEC } from './model';
import type MarketingBrief from '../marketing-briefs/model';
import { OWNER_ROLE } from '../users/model';
import { AppError } from '../../utils/app-error';

/**
 * Membuat satu konten AI (dipanggil worker marketing-content-generation; konten dibuat perencana jadwal tayang
 * atau lewat Buat Konten di menu Konten):
 *   0. tanpa tema/perintah: AI mengusulkan ide konten dulu (berbeda dari ide brand ini sebelumnya)
 *   1. model chat yang bisa melihat gambar membaca referensi → catatan gaya editing (TANPA warna)
 *      + prompt gambar yang memakai warna brand dari brief
 *   2. gambar dibuat lewat middleware, yang memilih model gambar dan menyimpan hasilnya ke Galeri Gambar
 *      akun middleware bisnis itu. Bila brief punya foto produk/logo, keduanya dikirim sebagai bahan
 *      (/v1/images/edits, diteruskan ke Gemini) supaya produk & logo tampil apa adanya, bukan digambar ulang;
 *      tanpa itu /v1/images/generations dari teks saja
 *      Video: AI menyusun adegan (satu per ±8 detik), tiap adegan dibuat Veo lewat /v1/videos/generations dengan
 *      foto produk terlampir, lalu klipnya disambung menjadi satu video vertikal + frame pratinjau
 *   3. caption ditulis terpisah dari brief + kategori (kategori tidak ikut ke gambar)
 *   4. semua tujuan tayangnya akun otomatis: hasilnya langsung "approved" (diposting saat jam tayang);
 *      ada akun manual: "draft", menunggu disetujui pemilik
 * Semua lewat middleware dengan secret key bisnis pemilik konten. Teks user di chat berisi permintaan bisnis
 * yang sebenarnya, supaya middleware menyisipkan skill, context pack, dan catatan memori yang cocok.
 */

// gambar referensi/produk lebih besar dari ini dilewati (dikirim sebagai base64 di body chat, batas middleware 20 MB)
const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;

// foto produk dari brief yang dikirim sebagai bahan gambar (urut posisi di brief)
const MAX_PRODUCT_PHOTOS = 3;

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

type ContentReference = { asset?: { name: string; media_type: string; file_url: string; thumbnail_url: string | null } | null };
type FlexParamLike = { value_param: string; description: string | null } | null;

// ukuran yang didukung model gambar GPT Image: persegi, potret, atau lanskap
const imageSizeFor = (format: string): string => {
  const [width, height] = format.split('x').map(Number);
  if (!width || !height || width === height) return '1024x1024';
  return height > width ? '1024x1536' : '1536x1024';
};

const aspectLabel = (format: string): string => {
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

const toImagePart = (image: InputImage): ChatContentPart => ({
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
interface ProductAssets {
  photos: InputImage[];
  logo: InputImage | null;
}

const productAssets = async (brief_id: string): Promise<ProductAssets> => {
  const assets = (await findAssetsByBriefId(brief_id)).filter((asset) => asset.is_active);
  const photos = assets
    .filter((asset) => asset.kind === 'foto_produk')
    .map((asset) => readImageFile(asset.file_url, `foto produk ${asset.name ?? asset.id}`))
    .filter((image): image is InputImage => image !== null)
    .slice(0, MAX_PRODUCT_PHOTOS);
  const logoAsset = assets.find((asset) => asset.kind === 'logo');
  const logo = logoAsset ? readImageFile(logoAsset.file_url, `logo ${logoAsset.name ?? logoAsset.id}`) : null;
  return { photos, logo };
};

// urutan gambar bahan sama dengan yang dikirim ke pembuat gambar: foto produk dulu, logo terakhir
const productInputs = (product: ProductAssets): InputImage[] => [...product.photos, ...(product.logo ? [product.logo] : [])];

// permintaan bisnis dalam satu kalimat: teks user di chat & keterangan gambar di Galeri middleware
const requestSummary = (content: MarketingContent, brief: MarketingBrief, platform: string): string =>
  `konten ${platform} untuk brand ${brief.brand_name}: ${content.prompt}`;

const briefSummary = (brief: MarketingBrief): string =>
  [
    `Brand: ${brief.brand_name}`,
    brief.description && `Description: ${brief.description}`,
  ]
    .filter(Boolean)
    .join('\n');

// JSON dari jawaban model (kadang dibungkus ```json atau diberi kalimat pembuka)
const parseJsonObject = (text: string): Record<string, unknown> | null => {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

interface ImagePlan {
  style_notes: string | null;
  image_prompt: string;
}

const planImage = async (
  auth: { apiKey: string },
  content: MarketingContent,
  brief: MarketingBrief,
  format: string,
  platform: string,
  references: InputImage[],
  product: ProductAssets
): Promise<ImagePlan> => {
  const palette = content.brand_colors.join(', ');
  const hasProduct = product.photos.length > 0;
  const system = [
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

  // gambar diberi label supaya model tahu mana referensi gaya dan mana produk asli
  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang gambar ${requestSummary(content, brief, platform)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya editing:' }, ...references.map(toImagePart));
  if (hasProduct) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));
  if (product.logo) parts.push({ type: 'text', text: 'Logo asli:' }, toImagePart(product.logo));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: system },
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
      `Color the background, typography and decorations only with these brand colors: ${palette}. Do not show color swatches, palette samples or hex codes anywhere in the image.`,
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

// ide konten yang sudah pernah dipakai brand ini, supaya ide baru tidak berulang
const RECENT_IDEAS = 10;

const formatScheduleDate = (at: Date): string =>
  new Intl.DateTimeFormat('id-ID', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(at);

/** Ide konten untuk jadwal tanpa tema: AI memilih sendiri dari brief, kategori, tanggal tayang & ide sebelumnya */
const proposeIdea = async (
  auth: { apiKey: string },
  content: MarketingContent,
  brief: MarketingBrief,
  platform: string,
  category: FlexParamLike
): Promise<string> => {
  const recent = await MarketingContent.findAll({
    where: { brief_id: brief.id, id: { [Op.ne]: content.id }, prompt: { [Op.ne]: '' } },
    attributes: ['prompt'],
    order: [['created_at', 'DESC']],
    limit: RECENT_IDEAS,
  });
  const system = [
    `Kamu perencana konten media sosial. Usulkan SATU ide konten ${platform} untuk brand berikut dalam bahasa Indonesia, 1-2 kalimat: apa yang ditampilkan di gambar dan pesan utamanya.`,
    briefSummary(brief),
    brief.target_audience && `Target pembeli: ${brief.target_audience}.`,
    brief.notes && `Catatan brand: ${brief.notes}`,
    category && `Kategori konten: ${category.value_param}.${category.description ? ` Arahan: ${category.description}` : ''}`,
    content.scheduled_at && `Jadwal tayang: ${formatScheduleDate(content.scheduled_at)} WIB. Boleh kaitkan dengan momen di sekitar tanggal itu bila relevan.`,
    recent.length > 0 && `Ide yang sudah pernah dipakai (jangan diulang, cari sudut lain):\n${recent.map((row) => `- ${row.prompt}`).join('\n')}`,
    'Jangan mengarang harga, diskon, atau promo yang tidak disebut di brief. Jawab hanya dengan ide itu, tanpa judul, tanpa tanda kutip, tanpa penjelasan.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const idea = await chatCompletion(
    auth,
    [
      { role: 'system', content: system },
      { role: 'user', content: `Usulkan ide konten ${platform} untuk brand ${brief.brand_name}` },
    ],
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );
  const cleaned = idea.replace(/^["“]|["”]$/g, '').trim().slice(0, 1000);
  if (!cleaned) throw new AppError('AI tidak berhasil mengusulkan ide konten, silakan buat ulang', 502);
  return cleaned;
};

interface VideoPlan {
  style_notes: string | null;
  scenes: string[];
}

/** Rencana video: satu prompt Veo per adegan ±8 detik, gaya dari referensi, warna dari brand, produk asli dari foto */
const planVideo = async (
  auth: { apiKey: string },
  content: MarketingContent,
  brief: MarketingBrief,
  platform: string,
  references: InputImage[],
  product: ProductAssets
): Promise<VideoPlan> => {
  const palette = content.brand_colors.join(', ');
  const sceneCount = Math.max(1, Math.round((content.duration_sec ?? VIDEO_CLIP_SEC) / VIDEO_CLIP_SEC));
  const hasProduct = product.photos.length > 0;
  const system = [
    `You are a creative director planning a short vertical (9:16) ${platform} promo video made by an AI video generator (Veo). It has ${sceneCount} scene(s) of about ${VIDEO_CLIP_SEC} seconds each, joined in order into one ${sceneCount * VIDEO_CLIP_SEC}-second video, so the scenes must flow as one story (e.g. hook, product detail, closing).`,
    references.length > 0
      ? 'The attached STYLE REFERENCES show the wanted visual style: study only their composition, lighting, camera feel, effects and mood. Do NOT reuse their colors, brand names, logos, products or wording.'
      : 'There are no style references: choose a clean, premium promotional look that suits the brand.',
    `COLORS: the set, background, props and lighting accents use ONLY this brand palette: ${palette}. Neutral white/black/grey may support it.`,
    hasProduct
      ? 'The video generator receives the REAL PRODUCT PHOTOS. Every scene must show the product exactly as photographed (same shape, colors, label text, logo and packaging); describe only the camera movement, setting, lighting and action around it. The product keeps its own real colors.'
      : 'The product/brand is described below. The video generator cannot see any photo, so describe the product visually from the description.',
    'Never ask for on-screen text, subtitles, captions or extra logos: text is added in the post caption instead.',
    briefSummary(brief),
    brief.notes && `Brand notes for the AI (apply only what concerns the video): ${brief.notes}`,
    `Request from the business: ${content.prompt}`,
    `Respond with JSON only, no other text: {"style_notes": "<the reference visual style in 2-4 short sentences, without colors; null if no references>", "scenes": [${Array.from({ length: sceneCount }, (_, i) => `"<scene ${i + 1}: one detailed English paragraph for Veo: subject, setting, camera movement, lighting, mood, ambient sound>"`).join(', ')}]}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang video ${requestSummary(content, brief, platform)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya:' }, ...references.map(toImagePart));
  if (hasProduct) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: system },
      { role: 'user', content: parts },
    ],
    // videonya dibuat di langkah berikut: tool middleware tidak ditawarkan di sini
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );

  const plan = parseJsonObject(answer);
  const scenes = (Array.isArray(plan?.['scenes']) ? plan['scenes'] : [])
    .filter((scene): scene is string => typeof scene === 'string' && scene.trim() !== '')
    .slice(0, sceneCount);
  if (scenes.length === 0) {
    logger.warn(`[content-generation] rancangan video tidak terbaca: ${answer.slice(0, 500)}`);
    throw new AppError('AI tidak berhasil menyusun rancangan video, silakan buat ulang', 502);
  }
  const styleNotes = typeof plan?.['style_notes'] === 'string' ? plan['style_notes'].trim() || null : null;

  // keaslian produk, warna, dan format ditegaskan lagi di setiap adegan
  const rules = [
    hasProduct && 'Use the product from the attached photo exactly as it is: same shape, colors, label text and logo; do not redraw or alter it.',
    `Use only these brand colors for the set and accents: ${palette}.`,
    'Vertical 9:16 video. No on-screen text, subtitles or watermarks.',
  ]
    .filter(Boolean)
    .join(' ');
  return { style_notes: references.length > 0 ? styleNotes : null, scenes: scenes.map((scene) => `${scene.trim()}\n\n${rules}`) };
};

const writeCaption = async (
  auth: { apiKey: string },
  content: MarketingContent,
  brief: MarketingBrief,
  platform: string,
  category: FlexParamLike
): Promise<string> => {
  const system = [
    `Kamu copywriter media sosial. Tulis SATU caption ${platform} dalam bahasa Indonesia untuk brand berikut.`,
    briefSummary(brief),
    // gaya bahasa caption ditentukan kategori konten
    category && `Kategori konten: ${category.value_param}.${category.description ? ` Arahan gaya bahasa: ${category.description}` : ''}`,
    brief.target_audience && `Target pembeli: ${brief.target_audience}.`,
    brief.notes && `Catatan brand (wajib diikuti untuk caption, termasuk klaim yang boleh, kata terlarang, dan yang wajib disebut): ${brief.notes}`,
    `Permintaan bisnis: ${content.prompt}`,
    // hashtag wajib dari brief selalu ikut; AI menambah sendiri yang relevan dengan isi konten
    brief.hashtags.length > 0
      ? `Akhiri dengan hashtag ini, lalu tambahkan 2-4 hashtag lain yang relevan dengan isi konten: ${brief.hashtags.join(' ')}`
      : 'Akhiri dengan 3-6 hashtag yang relevan dengan brand dan isi konten.',
    'Maksimal 2200 karakter. Jawab hanya dengan isi caption, tanpa judul, tanpa tanda kutip, tanpa penjelasan.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const caption = await chatCompletion(
    auth,
    [
      { role: 'system', content: system },
      {
        role: 'user',
        content: `Tulis caption ${requestSummary(content, brief, platform)}${category ? ` (kategori ${category.value_param})` : ''}`,
      },
    ],
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );
  return caption.replace(/^["“]|["”]$/g, '').trim().slice(0, 2200);
};

// pesan error yang bisa dibaca pemilik bisnis
const errorMessage = (err: unknown): string => {
  if (err instanceof AppError) return err.errors?.[0]?.message ?? err.message;
  return err instanceof Error ? err.message : 'Terjadi kesalahan saat membuat konten';
};

export const processContent = async (id: string): Promise<void> => {
  const content = await findContentById(id);
  if (!content) return;

  try {
    const brief = await findBriefById(content.brief_id);
    if (!brief) throw new AppError('Brief konten ini sudah dihapus', 400);

    const format = (content.get('format') as FlexParamLike)?.value_param ?? '1080x1080';
    const platform = (content.get('platform') as FlexParamLike)?.value_param ?? 'media sosial';
    const category = content.get('category') as FlexParamLike;
    const references = referenceImages((content.get('references') as ContentReference[] | undefined) ?? []);
    const product = await productAssets(brief.id);

    // Owner pembuat konten boleh dibuatkan akun middleware otomatis; selain itu key bisnis harus sudah ada
    const requester =
      content.user_id === content.owner_id ? { user_id: content.user_id, role: OWNER_ROLE, email: content.created_by } : null;

    const result = await withBusinessMiddleware(content.owner_id, requester, async (auth) => {
      // konten jadwal tanpa tema: ide dibuat dulu dan disimpan, supaya terlihat saat ditinjau
      if (!content.prompt.trim()) {
        content.prompt = await proposeIdea(auth, content, brief, platform, category);
        await updateContent(id, { prompt: content.prompt, updated_by: 'system' });
      }
      const caption = () => writeCaption(auth, content, brief, platform, category);

      if (content.media_type === 'video') {
        const plan = await planVideo(auth, content, brief, platform, references, product);
        // adegan dibuat berurutan (middleware hanya membuat satu video sekaligus), lalu disambung
        const clips: Buffer[] = [];
        let model = 'video';
        for (const scene of plan.scenes) {
          const clip = await generateVideoClip(auth, { prompt: scene, images: product.photos });
          clips.push(clip.buffer);
          model = clip.model;
        }
        const video = await joinVideoClips(clips);
        return {
          style_notes: plan.style_notes,
          prompt: plan.scenes.map((scene, index) => `Adegan ${index + 1}: ${scene}`).join('\n\n'),
          media: { buffer: video, mimeType: 'video/mp4', model, extension: '.mp4' },
          thumbnail: await videoThumbnail(video),
          caption: await caption(),
        };
      }

      const plan = await planImage(auth, content, brief, format, platform, references, product);
      // AI_IMAGE_MODEL kosong: middleware memilih model gambar akun bisnis
      const request = {
        prompt: plan.image_prompt,
        size: imageSizeFor(format),
        alt: requestSummary(content, brief, platform),
        model: process.env.AI_IMAGE_MODEL?.trim() || undefined,
      };
      const inputs = productInputs(product);
      const image = inputs.length > 0 ? await editImage(auth, { ...request, images: inputs }) : await generateImage(auth, request);
      return {
        style_notes: plan.style_notes,
        prompt: plan.image_prompt,
        media: { ...image, extension: EXTENSION_BY_MIME[image.mimeType] ?? '.png' },
        thumbnail: null as Buffer | null,
        caption: await caption(),
      };
    });

    const t = await sequelize.transaction();
    try {
      // konten bisa dihapus selama AI bekerja: hasilnya tidak disimpan
      const current = await findContentById(id, t);
      if (!current) {
        await t.commit();
        return;
      }
      const saveFile = (name: string, mimetype: string, buffer: Buffer) =>
        uploadDocumentService(
          { originalname: name, mimetype, buffer, size: buffer.length } as Express.Multer.File,
          { user_id: current.user_id, created_by: 'system', updated_by: 'system', ref_id: id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
          t
        );
      const document = await saveFile(`konten-${id}${result.media.extension}`, result.media.mimeType, result.media.buffer);
      const thumbnail = result.thumbnail ? await saveFile(`konten-${id}-pratinjau.jpg`, 'image/jpeg', result.thumbnail) : null;
      // hasil dari pembuatan sebelumnya (buat ulang) diganti
      if (current.result_file_id) await deleteDocumentService(current.result_file_id, 'system', t);
      if (current.thumbnail_file_id) await deleteDocumentService(current.thumbnail_file_id, 'system', t);

      // punya tujuan tayang & semuanya akun otomatis (dari jadwal atau Buat Konten): langsung disetujui & diposting
      // saat jam tayang. Ada akun manual: tunggu disetujui pemilik
      const autoApprove = (await countActivePublicationsForContent(id, t)) > 0 && !(await contentNeedsApproval(id, t));
      await updateContent(
        id,
        {
          status: autoApprove ? 'approved' : 'draft',
          ...(autoApprove && { reviewed_at: new Date(), reviewed_by: 'system' }),
          style_notes: result.style_notes,
          image_prompt: result.prompt,
          image_model: result.media.model,
          result_file_id: document.id,
          result_url: document.file_url,
          thumbnail_file_id: thumbnail?.id ?? null,
          thumbnail_url: thumbnail?.file_url ?? null,
          caption: result.caption,
          error: null,
          finished_at: new Date(),
          updated_by: 'system',
        },
        t
      );
      await t.commit();
    } catch (err) {
      await t.rollback();
      throw err;
    }
  } catch (err) {
    const message = errorMessage(err);
    logger.error(`[content-generation] konten ${id} gagal: ${message}`);
    await updateContent(id, { status: 'failed', error: message, finished_at: new Date(), updated_by: 'system' });
  }
};
