import path from 'path';
import { Op } from 'sequelize';
import sequelize from '../../databases';
import logger from '../../config/logger';
import {
  chatCompletion,
  editImage,
  generateImage,
  generateMusic,
  generateVideoClip,
  type ChatContentPart,
  type InputImage,
} from '../../clients/middleware-ai';
import { assembleVideo, videoThumbnail } from '../marketing-publications/video';
import { createScenes, findScenesByContent, updateScene } from '../marketing-content-scenes/repository';
import { CONTENT_SCENE_FILE_REF_TYPE, SCENE_MUSIC_LEVELS, type SceneMusicLevel } from '../marketing-content-scenes/model';
import { withBusinessMiddleware } from '../ai-connector/service';
import { findBriefById } from '../marketing-briefs/repository';
import { findAssetsByBriefId } from '../marketing-brief-assets/repository';
import { readDocumentFile, uploadDocumentService, deleteDocumentService } from '../documents/service';
import { findContentById, updateContent } from './repository';
import { contentNeedsApproval, countActivePublicationsForContent } from '../marketing-publications/repository';
import MarketingContent, { MARKETING_CONTENT_FILE_REF_TYPE, VIDEO_CLIP_SEC, type ConsistencyGuide, type StoryTemplate } from './model';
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
 *      Video: AI menyusun storyboard sekali (panduan konsistensi tokoh & gaya + adegan sesuai template cerita &
 *      durasi), tiap adegan dibuat Veo lewat /v1/videos/generations (foto produk hanya di adegan produk) dan disimpan
 *      per adegan, lalu klipnya dipotong, disambung, & diberi teks layar menjadi satu video vertikal + pratinjau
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

// alur cerita per template; jumlah adegan menyesuaikan durasi, adegan terakhir selalu ajakan beli
const STORY_ARCS: Record<StoryTemplate, { arc: string[]; guidance: string }> = {
  drama_dialog: {
    arc: ['Hook', 'Masalah', 'Pengenalan produk', 'Produk', 'Reaksi', 'Respons orang lain', 'Pemakaian sehari-hari', 'Ajakan beli'],
    guidance:
      'A short relatable drama with 1-3 recurring characters who talk to each other or to the camera in natural, casual Indonesian. The product appears in the middle of the story and solves the problem shown at the start. Scenes that show the product (introduction, product close-up, daily use, call to action) use the real product photo.',
  },
  product_showcase: {
    arc: ['Pembuka', 'Detail produk', 'Suasana pemakaian', 'Keunggulan', 'Ajakan beli'],
    guidance:
      'A cinematic product showcase without recurring people (hands only when needed). A calm off-screen narrator speaks short Indonesian lines. Every scene shows the real product.',
  },
};

// ucapan yang muat di satu adegan dan selesai ±1 detik sebelum adegan berakhir: ±1,8 kata per detik
const maxDialogWords = (seconds: number) => Math.max(5, Math.round((seconds - 1) * 1.8));

/** durasi tiap adegan: klip 10 detik, adegan terakhir sisanya (30 = 3 × 10, 45 = 4 × 10 + 5, 60 = 6 × 10) */
const sceneDurations = (total: number): number[] => {
  const count = Math.max(1, Math.ceil(total / VIDEO_CLIP_SEC));
  return Array.from({ length: count }, (_, i) => (i < count - 1 ? VIDEO_CLIP_SEC : total - VIDEO_CLIP_SEC * (count - 1)));
};

interface PlannedScene {
  title: string;
  duration_sec: number;
  visual: string | null;
  speaker: string | null;
  dialog: string | null;
  on_screen_text: string | null;
  uses_product: boolean;
  music_level: SceneMusicLevel;
  prompt: string;
}

interface Storyboard {
  style_notes: string | null;
  guide: ConsistencyGuide;
  music_prompt: string | null;
  scenes: PlannedScene[];
}

const textOrNull = (value: unknown, max?: number): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  return max ? text.slice(0, max) : text;
};

/**
 * Prompt Veo lengkap satu adegan: tanda tokoh ({KARAKTER}, ...) & gaya ({GAYA}) diganti deskripsinya supaya tampilan
 * sama di semua klip, foto produk asli diingatkan bila dilampirkan, ucapan dipastikan ada dalam tanda kutip, lalu aturan
 * warna & format. Dipakai saat rencana dibuat dan saat dialog adegan diubah.
 */
export const composeScenePrompt = (
  base: string,
  scene: { dialog: string | null; uses_product: boolean },
  guide: ConsistencyGuide,
  palette: string,
  hasProductPhotos: boolean
): string => {
  let prompt = base.replace(/\{GAYA\}/g, guide.style);
  for (const [tag, description] of Object.entries(guide.characters)) prompt = prompt.split(`{${tag}}`).join(description);
  if (!prompt.includes(guide.style)) prompt = `${guide.style} ${prompt}`;
  if (scene.dialog && !prompt.includes(`"${scene.dialog}"`)) prompt += ` Dialogue in Indonesian: "${scene.dialog}"`;
  return [
    scene.uses_product && hasProductPhotos && 'Use the reference photo of the product exactly as shown: same shape, colors, label text and logo; do not redraw or alter it.',
    prompt,
    `Where natural, use these brand colors in the set, props and accents: ${palette}.`,
    scene.dialog && 'The spoken line starts within the first second and is finished before the last second of the clip.',
    // satu backsound untuk seluruh video ditambahkan backend; musik per klip akan berganti-ganti di setiap sambungan
    'Natural ambient sound only: no background music, no singing.',
    'Vertical 9:16 video. No on-screen text, subtitles or watermarks.',
  ]
    .filter(Boolean)
    .join(' ');
};

/** Storyboard video: panduan konsistensi (tokoh & gaya) + adegan sesuai template cerita & durasi */
const planStoryboard = async (
  auth: { apiKey: string },
  content: MarketingContent,
  brief: MarketingBrief,
  platform: string,
  references: InputImage[],
  product: ProductAssets
): Promise<Storyboard> => {
  const palette = content.brand_colors.join(', ');
  const template = STORY_ARCS[content.story_template ?? 'product_showcase'];
  const durations = sceneDurations(content.duration_sec ?? VIDEO_CLIP_SEC);
  const hasProduct = product.photos.length > 0;
  const isDrama = content.story_template === 'drama_dialog';

  const system = [
    `You are a creative director writing a storyboard for a ${durations.reduce((a, b) => a + b, 0)}-second vertical (9:16) ${platform} promo video. Each scene is generated separately by an AI video generator (Veo) and the clips are joined in order, so the look must stay consistent between scenes.`,
    template.guidance,
    `Use this story arc in order, compressed or selected to EXACTLY ${durations.length} scene(s); the last scene is always the call to action: ${template.arc.join(' → ')}.`,
    `Scene durations in seconds, in order: ${durations.join(', ')}. A spoken line must be short enough to be FINISHED at least 1 second before its scene ends; never split one sentence across two scenes, each line is a complete thought on its own (${durations.map((seconds) => `max ${maxDialogWords(seconds)} words for ${seconds} s`).join(', ')}).`,
    isDrama
      ? 'Define each recurring character ONCE in "characters" (tag in capitals, e.g. KARAKTER, TEMAN, REKAN) with a precise English description of age, ethnicity, hair, outfit and makeup, matching the target audience below. Scene prompts refer to them only by tag in curly braces, e.g. {KARAKTER}.'
      : 'Use no recurring characters: "characters" is an empty object and the speaker is NARATOR (off-screen voiceover).',
    'Define "style" ONCE: lighting, camera look and mood in English, ending with "vertical 9:16 framing, no on-screen text, no subtitles, no watermark". Scene prompts include it only as {GAYA}.',
    references.length > 0
      ? 'The attached STYLE REFERENCES show the wanted visual style: use only their composition, lighting, camera feel and mood. Do NOT reuse their colors, brand names, logos, products or wording.'
      : null,
    hasProduct
      ? 'The real product photo is attached and will be given to the video generator in scenes with "uses_product": true; in those scenes describe only how the product is held, placed, sprayed or used, never its design.'
      : 'There is no product photo: when the product appears, describe it from the brand description, and keep logos or text on it vague.',
    'Make the video feel alive and comfortable to watch, never stiff: vary the shot size between consecutive scenes (wide, medium, close-up, macro), give every scene a gentle camera movement (slow push-in, handheld follow, pan, orbit, rack focus), show natural acting with small gestures, glances and real interaction instead of posing, and keep continuity of light, time of day and wardrobe so each scene flows into the next.',
    'Each scene "prompt" is ONE English paragraph for Veo: start with the tags of the characters in the scene and {GAYA}, then setting, action, camera movement and ambient sound (no music: one backsound is added over the whole video later); if someone speaks, write who speaks and the exact Indonesian line in double quotes ("says in Indonesian: \"...\""). Never ask for on-screen text or logos.',
    content.with_music
      ? 'One instrumental backsound plays under the whole video and must fit the story and the brand (e.g. romance: warm acoustic guitar and soft piano, slow; promo or event: upbeat and energetic; education: light and calm). Describe it ONCE in "music" in English: genre, instruments, tempo and mood, instrumental only. For each scene set "music": "full" when nobody speaks and music lifts the moment (opening, product close-up, call to action), "soft" when someone speaks, "none" only when silence makes the moment stronger (a sad or surprising beat, a dramatic pause before the product appears); use "none" sparingly.'
      : null,
    '"on_screen_text" is a short Indonesian caption (max 40 characters) that the backend overlays on the scene; "visual" is a one-sentence Indonesian description of the scene for the business owner.',
    briefSummary(brief),
    brief.target_audience && `Target audience: ${brief.target_audience}`,
    brief.notes && `Brand notes for the AI (apply only what concerns the video): ${brief.notes}`,
    `Request from the business: ${content.prompt}`,
    `Respond with JSON only, no other text: {"style_notes": "<reference visual style in 1-3 sentences without colors, or null>", "characters": {"TAG": "<English description>"}, "style": "<English style>", "call_to_action": "<short Indonesian call to action>", "music": "<English backsound description>", "scenes": [{"title": "<role in the arc, Indonesian>", "visual": "<Indonesian>", "speaker": "<TAG or NARATOR or null>", "dialog": "<Indonesian line or null>", "on_screen_text": "<Indonesian or null>", "uses_product": true, "music": "full | soft | none", "prompt": "<English Veo prompt>"}]}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang storyboard video ${requestSummary(content, brief, platform)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya:' }, ...references.map(toImagePart));
  if (hasProduct) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: system },
      { role: 'user', content: parts },
    ],
    // videonya dibuat di langkah berikut: tool middleware tidak ditawarkan di sini
    { conversationId: `marketing-content-${content.id}`, tools: false, maxTokens: 4000 }
  );

  const plan = parseJsonObject(answer);
  const rawScenes = (Array.isArray(plan?.['scenes']) ? plan['scenes'] : []).filter(
    (scene): scene is Record<string, unknown> => typeof scene === 'object' && scene !== null && typeof (scene as Record<string, unknown>)['prompt'] === 'string'
  );
  if (rawScenes.length === 0) {
    logger.warn(`[content-generation] storyboard video tidak terbaca: ${answer.slice(0, 500)}`);
    throw new AppError('AI tidak berhasil menyusun storyboard video, silakan buat ulang', 502);
  }

  const rawCharacters = plan?.['characters'];
  const characters: Record<string, string> = {};
  if (isDrama && rawCharacters && typeof rawCharacters === 'object' && !Array.isArray(rawCharacters)) {
    for (const [tag, description] of Object.entries(rawCharacters as Record<string, unknown>)) {
      if (typeof description === 'string' && description.trim()) characters[tag.replace(/[{}]/g, '').toUpperCase()] = description.trim();
    }
  }
  const guide: ConsistencyGuide = {
    characters,
    style:
      textOrNull(plan?.['style']) ?? 'Natural soft light, smooth cinematic camera, shallow depth of field, vertical 9:16 framing, no on-screen text, no subtitles, no watermark.',
    call_to_action: textOrNull(plan?.['call_to_action'], 150),
  };

  const scenes = durations.map((duration_sec, index): PlannedScene | null => {
    const raw = rawScenes[index];
    if (!raw) return null;
    const dialog = textOrNull(raw['dialog'], 300);
    const uses_product = raw['uses_product'] === true || !isDrama;
    // tingkat backsound tidak terbaca: pelan bila ada ucapan, penuh bila tidak
    const music = String(raw['music'] ?? '').trim().toLowerCase() as SceneMusicLevel;
    const music_level = SCENE_MUSIC_LEVELS.includes(music) ? music : dialog ? 'soft' : 'full';
    return {
      title: textOrNull(raw['title'], 100) ?? template.arc[Math.min(index, template.arc.length - 1)]!,
      duration_sec,
      visual: textOrNull(raw['visual']),
      speaker: textOrNull(raw['speaker'], 50)?.replace(/[{}]/g, '').toUpperCase() ?? null,
      dialog,
      on_screen_text: textOrNull(raw['on_screen_text'], 150),
      uses_product,
      music_level,
      prompt: composeScenePrompt(String(raw['prompt']).trim(), { dialog, uses_product }, guide, palette, hasProduct),
    };
  });
  const planned = scenes.filter((scene): scene is PlannedScene => scene !== null);
  // AI memberi lebih sedikit adegan: adegan terakhir tetap memakai sisa durasi
  if (planned.length < durations.length) {
    logger.warn(`[content-generation] storyboard hanya ${planned.length} dari ${durations.length} adegan`);
  }
  const styleNotes = textOrNull(plan?.['style_notes']);
  return { style_notes: references.length > 0 ? styleNotes : null, guide, music_prompt: textOrNull(plan?.['music'], 500), scenes: planned };
};

const MUSIC_EXTENSIONS: Record<string, string> = { 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/wav': '.wav', 'audio/ogg': '.ogg', 'video/mp4': '.mp4' };

/**
 * Backsound video: dibuat AI sekali per konten lalu disimpan, jadi menyambung ulang (ubah teks layar, tingkat musik,
 * buat ulang adegan) memakai file yang sama. Gagal dibuat (mis. limit musik habis) tidak menggagalkan video: video jadi
 * tanpa backsound, dan musiknya dicoba lagi saat video disambung ulang.
 */
const backsoundFor = async (auth: { apiKey: string }, content: MarketingContent, brief: MarketingBrief): Promise<Buffer | null> => {
  if (!content.with_music) return null;
  const saved = content.music_url ? readDocumentFile(content.music_url) : null;
  if (saved) return saved;
  // storyboard lama belum punya suasana musik: diturunkan dari brand & permintaan
  const mood = content.music_prompt ?? `Instrumental music that fits the brand "${brief.brand_name}" and this video idea: ${content.prompt.slice(0, 400)}`;
  try {
    const music = await generateMusic(auth, `Background music for a short vertical promo video, about 60 seconds, smooth enough to loop. ${mood}`);
    const t = await sequelize.transaction();
    try {
      const document = await uploadDocumentService(
        {
          originalname: `backsound-${content.id}${MUSIC_EXTENSIONS[music.mimeType] ?? '.mp3'}`,
          mimetype: music.mimeType,
          buffer: music.buffer,
          size: music.buffer.length,
        } as Express.Multer.File,
        { user_id: content.user_id, created_by: 'system', updated_by: 'system', ref_id: content.id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
        t
      );
      if (content.music_file_id) await deleteDocumentService(content.music_file_id, 'system', t);
      await updateContent(content.id, { music_file_id: document.id, music_url: document.file_url, updated_by: 'system' }, t);
      await t.commit();
    } catch (err) {
      await t.rollback();
      throw err;
    }
    return music.buffer;
  } catch (err) {
    logger.warn(`[content-generation] backsound konten ${content.id} gagal dibuat, video disambung tanpa backsound: ${errorMessage(err)}`);
    return null;
  }
};

/**
 * Klip setiap adegan yang belum jadi dibuat berurutan (middleware hanya membuat satu video sekaligus), lalu disimpan,
 * supaya adegan yang sudah jadi tidak hilang bila kuota video habis di tengah jalan. Mengembalikan adegan terbaru.
 */
const generateSceneClips = async (auth: { apiKey: string }, content: MarketingContent, product: ProductAssets) => {
  for (const scene of await findScenesByContent(content.id)) {
    if (scene.status === 'done' && scene.clip_url && readDocumentFile(scene.clip_url)) continue;
    await updateScene(scene.id, { status: 'generating', attempts: scene.attempts + 1, error: null, started_at: new Date(), updated_by: 'system' });
    try {
      const clip = await generateVideoClip(auth, { prompt: scene.prompt, images: scene.uses_product ? product.photos : [] });
      const t = await sequelize.transaction();
      try {
        const document = await uploadDocumentService(
          { originalname: `adegan-${scene.id}.mp4`, mimetype: 'video/mp4', buffer: clip.buffer, size: clip.buffer.length } as Express.Multer.File,
          { user_id: content.user_id, created_by: 'system', updated_by: 'system', ref_id: scene.id, ref_type: CONTENT_SCENE_FILE_REF_TYPE },
          t
        );
        if (scene.clip_file_id) await deleteDocumentService(scene.clip_file_id, 'system', t);
        await updateScene(
          scene.id,
          { status: 'done', clip_file_id: document.id, clip_url: document.file_url, model: clip.model, finished_at: new Date(), updated_by: 'system' },
          t
        );
        await t.commit();
      } catch (err) {
        await t.rollback();
        throw err;
      }
    } catch (err) {
      const message = errorMessage(err);
      await updateScene(scene.id, { status: 'failed', error: message, finished_at: new Date(), updated_by: 'system' });
      throw new AppError(
        `Adegan ${scene.position} (${scene.title}) gagal dibuat: ${message}. Adegan yang sudah jadi tetap tersimpan; klik Lanjutkan untuk membuat sisanya.`,
        502
      );
    }
  }
  return findScenesByContent(content.id);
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
        // storyboard dibuat sekali; buat ulang adegan / lanjutkan memakai storyboard yang sama
        if ((await findScenesByContent(id)).length === 0) {
          const board = await planStoryboard(auth, content, brief, platform, references, product);
          const t = await sequelize.transaction();
          try {
            await updateContent(
              id,
              { consistency_guide: board.guide, style_notes: board.style_notes, music_prompt: board.music_prompt, updated_by: 'system' },
              t
            );
            await createScenes(
              board.scenes.map((scene, index) => ({ ...scene, content_id: id, position: index + 1, created_by: 'system', updated_by: 'system' })),
              t
            );
            await t.commit();
          } catch (err) {
            await t.rollback();
            throw err;
          }
          content.style_notes = board.style_notes;
          content.music_prompt = board.music_prompt;
        }
        const scenes = await generateSceneClips(auth, content, product);
        const music = await backsoundFor(auth, content, brief);
        const video = await assembleVideo(
          scenes.map((scene) => ({
            clip: readDocumentFile(scene.clip_url ?? '') ?? Buffer.alloc(0),
            duration: scene.duration_sec,
            text: scene.on_screen_text,
            music: scene.music_level,
          })),
          content.with_text_overlay,
          music
        );
        return {
          style_notes: content.style_notes,
          prompt: scenes.map((scene) => `Adegan ${scene.position} – ${scene.title} (${scene.duration_sec} dtk): ${scene.visual ?? ''}`).join('\n'),
          media: { buffer: video, mimeType: 'video/mp4', model: scenes[scenes.length - 1]?.model ?? 'video', extension: '.mp4' },
          thumbnail: await videoThumbnail(video),
          // menyambung ulang setelah adegan diubah tidak menulis ulang caption yang sudah ada
          caption: content.caption ?? (await caption()),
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
