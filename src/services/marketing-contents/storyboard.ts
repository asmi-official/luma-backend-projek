import { chatCompletion, type ChatContentPart } from '../../clients/middleware-ai';
import logger from '../../config/logger';
import { AppError } from '../../utils/app-error';
import { SCENE_MUSIC_LEVELS, type SceneMusicLevel } from '../marketing-content-scenes/model';
import { briefSummary, evaluationNote, requestSummary, toImagePart, type GenerationContext, type MiddlewareAuth } from './context';
import { VIDEO_CLIP_SEC, type ConsistencyGuide, type StoryTemplate } from './model';
import type MarketingContent from './model';
import { parseJsonObject } from '../../utils/parse-json';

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
 * warna & format.
 */
const composeScenePrompt = (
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

const isDrama = (content: MarketingContent): boolean => content.story_template === 'drama_dialog';
const storyArc = (content: MarketingContent) => STORY_ARCS[content.story_template ?? 'product_showcase'];

const storyboardInstructions = (context: GenerationContext, durations: number[]): string => {
  const { content, brief, platform, references, product } = context;
  const template = storyArc(content);
  return [
    `You are a creative director writing a storyboard for a ${durations.reduce((a, b) => a + b, 0)}-second vertical (9:16) ${platform} promo video. Each scene is generated separately by an AI video generator (Veo) and the clips are joined in order, so the look must stay consistent between scenes.`,
    template.guidance,
    `Use this story arc in order, compressed or selected to EXACTLY ${durations.length} scene(s); the last scene is always the call to action: ${template.arc.join(' → ')}.`,
    `Scene durations in seconds, in order: ${durations.join(', ')}. A spoken line must be short enough to be FINISHED at least 1 second before its scene ends; never split one sentence across two scenes, each line is a complete thought on its own (${durations.map((seconds) => `max ${maxDialogWords(seconds)} words for ${seconds} s`).join(', ')}).`,
    isDrama(content)
      ? 'Define each recurring character ONCE in "characters" (tag in capitals, e.g. KARAKTER, TEMAN, REKAN) with a precise English description of age, ethnicity, hair, outfit and makeup, matching the target audience below. Scene prompts refer to them only by tag in curly braces, e.g. {KARAKTER}.'
      : 'Use no recurring characters: "characters" is an empty object and the speaker is NARATOR (off-screen voiceover).',
    'Define "style" ONCE: lighting, camera look and mood in English, ending with "vertical 9:16 framing, no on-screen text, no subtitles, no watermark". Scene prompts include it only as {GAYA}.',
    references.length > 0
      ? 'The attached STYLE REFERENCES show the wanted visual style: use only their composition, lighting, camera feel and mood. Do NOT reuse their colors, brand names, logos, products or wording.'
      : null,
    product.photos.length > 0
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
    evaluationNote(context),
    `Respond with JSON only, no other text: {"style_notes": "<reference visual style in 1-3 sentences without colors, or null>", "characters": {"TAG": "<English description>"}, "style": "<English style>", "call_to_action": "<short Indonesian call to action>", "music": "<English backsound description>", "scenes": [{"title": "<role in the arc, Indonesian>", "visual": "<Indonesian>", "speaker": "<TAG or NARATOR or null>", "dialog": "<Indonesian line or null>", "on_screen_text": "<Indonesian or null>", "uses_product": true, "music": "full | soft | none", "prompt": "<English Veo prompt>"}]}`,
  ]
    .filter(Boolean)
    .join('\n\n');
};

type Answer = Record<string, unknown> | null;

// panduan konsistensi: tokoh yang dipakai di semua adegan (hanya drama), gaya, dan ajakan beli
const readGuide = (plan: Answer, withCharacters: boolean): ConsistencyGuide => {
  const rawCharacters = plan?.['characters'];
  const characters: Record<string, string> = {};
  if (withCharacters && rawCharacters && typeof rawCharacters === 'object' && !Array.isArray(rawCharacters)) {
    for (const [tag, description] of Object.entries(rawCharacters as Record<string, unknown>)) {
      if (typeof description === 'string' && description.trim()) characters[tag.replace(/[{}]/g, '').toUpperCase()] = description.trim();
    }
  }
  return {
    characters,
    style:
      textOrNull(plan?.['style']) ?? 'Natural soft light, smooth cinematic camera, shallow depth of field, vertical 9:16 framing, no on-screen text, no subtitles, no watermark.',
    call_to_action: textOrNull(plan?.['call_to_action'], 150),
  };
};

const readScene = (raw: Record<string, unknown>, index: number, duration_sec: number, guide: ConsistencyGuide, { content, product }: GenerationContext): PlannedScene => {
  const dialog = textOrNull(raw['dialog'], 300);
  const uses_product = raw['uses_product'] === true || !isDrama(content);
  // tingkat backsound tidak terbaca: pelan bila ada ucapan, penuh bila tidak
  const music = String(raw['music'] ?? '').trim().toLowerCase() as SceneMusicLevel;
  const music_level = SCENE_MUSIC_LEVELS.includes(music) ? music : dialog ? 'soft' : 'full';
  const { arc } = storyArc(content);
  return {
    title: textOrNull(raw['title'], 100) ?? arc[Math.min(index, arc.length - 1)]!,
    duration_sec,
    visual: textOrNull(raw['visual']),
    speaker: textOrNull(raw['speaker'], 50)?.replace(/[{}]/g, '').toUpperCase() ?? null,
    dialog,
    on_screen_text: textOrNull(raw['on_screen_text'], 150),
    uses_product,
    music_level,
    prompt: composeScenePrompt(String(raw['prompt']).trim(), { dialog, uses_product }, guide, content.brand_colors.join(', '), product.photos.length > 0),
  };
};

const readStoryboard = (answer: string, durations: number[], context: GenerationContext): Storyboard => {
  const plan = parseJsonObject(answer);
  const rawScenes = (Array.isArray(plan?.['scenes']) ? plan['scenes'] : []).filter(
    (scene): scene is Record<string, unknown> => typeof scene === 'object' && scene !== null && typeof (scene as Record<string, unknown>)['prompt'] === 'string'
  );
  if (rawScenes.length === 0) {
    logger.warn(`[content-generation] storyboard video tidak terbaca: ${answer.slice(0, 500)}`);
    throw new AppError('AI tidak berhasil menyusun storyboard video, silakan buat ulang', 502);
  }

  const guide = readGuide(plan, isDrama(context.content));
  const scenes = durations.flatMap((seconds, index) => {
    const raw = rawScenes[index];
    return raw ? [readScene(raw, index, seconds, guide, context)] : [];
  });
  if (scenes.length < durations.length) {
    logger.warn(`[content-generation] storyboard hanya ${scenes.length} dari ${durations.length} adegan`);
  }
  return {
    style_notes: context.references.length > 0 ? textOrNull(plan?.['style_notes']) : null,
    guide,
    music_prompt: textOrNull(plan?.['music'], 500),
    scenes,
  };
};

/** Storyboard video: panduan konsistensi (tokoh & gaya) + adegan sesuai template cerita & durasi */
export const planStoryboard = async (auth: MiddlewareAuth, context: GenerationContext): Promise<Storyboard> => {
  const { content, references, product } = context;
  const durations = sceneDurations(content.duration_sec ?? VIDEO_CLIP_SEC);

  const parts: ChatContentPart[] = [{ type: 'text', text: `Rancang storyboard video ${requestSummary(context)}` }];
  if (references.length > 0) parts.push({ type: 'text', text: 'Referensi gaya:' }, ...references.map(toImagePart));
  if (product.photos.length > 0) parts.push({ type: 'text', text: 'Foto produk asli:' }, ...product.photos.map(toImagePart));

  const answer = await chatCompletion(
    auth,
    [
      { role: 'system', content: storyboardInstructions(context, durations) },
      { role: 'user', content: parts },
    ],
    // videonya dibuat di langkah berikut: tool middleware tidak ditawarkan di sini
    { conversationId: `marketing-content-${content.id}`, tools: false, maxTokens: 4000 }
  );
  return readStoryboard(answer, durations, context);
};
