import { generateMusic, generateVideoClip } from '../../clients/middleware-ai';
import logger from '../../config/logger';
import sequelize from '../../databases';
import { AppError } from '../../utils/app-error';
import { deleteDocumentService, readDocumentFile, uploadDocumentService } from '../documents/service';
import { CONTENT_SCENE_FILE_REF_TYPE } from '../marketing-content-scenes/model';
import { createScenes, findScenesByContent, updateScene } from '../marketing-content-scenes/repository';
import { assembleVideo, videoThumbnail } from '../marketing-publications/video';
import { errorMessage, generatedFile, SYSTEM_FILE, type GeneratedContent, type GenerationContext, type MiddlewareAuth } from './context';
import { MARKETING_CONTENT_FILE_REF_TYPE } from './model';
import { updateContent } from './repository';
import { planStoryboard } from './storyboard';

const MUSIC_EXTENSIONS: Record<string, string> = { 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/wav': '.wav', 'audio/ogg': '.ogg', 'video/mp4': '.mp4' };

/**
 * Backsound video: dibuat AI sekali per konten lalu disimpan, jadi menyambung ulang (ubah teks layar, tingkat musik,
 * buat ulang adegan) memakai file yang sama. Gagal dibuat (mis. limit musik habis) tidak menggagalkan video: video jadi
 * tanpa backsound, dan musiknya dicoba lagi saat video disambung ulang.
 */
const backsoundFor = async (auth: MiddlewareAuth, { content, brief }: GenerationContext): Promise<Buffer | null> => {
  if (!content.with_music) return null;
  const saved = content.music_url ? readDocumentFile(content.music_url) : null;
  if (saved) return saved;
  // storyboard lama belum punya suasana musik: diturunkan dari brand & permintaan
  const mood = content.music_prompt ?? `Instrumental music that fits the brand "${brief.brand_name}" and this video idea: ${content.prompt.slice(0, 400)}`;
  try {
    const music = await generateMusic(auth, `Background music for a short vertical promo video, about 60 seconds, smooth enough to loop. ${mood}`);
    await sequelize.transaction(async (t) => {
      const document = await uploadDocumentService(
        generatedFile(`backsound-${content.id}${MUSIC_EXTENSIONS[music.mimeType] ?? '.mp3'}`, music.mimeType, music.buffer),
        { ...SYSTEM_FILE, user_id: content.user_id, ref_id: content.id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
        t
      );
      if (content.music_file_id) await deleteDocumentService(content.music_file_id, 'system', t);
      await updateContent(content.id, { music_file_id: document.id, music_url: document.file_url, updated_by: 'system' }, t);
    });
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
const generateSceneClips = async (auth: MiddlewareAuth, { content, product }: GenerationContext) => {
  for (const scene of await findScenesByContent(content.id)) {
    if (scene.status === 'done' && scene.clip_url && readDocumentFile(scene.clip_url)) continue;
    await updateScene(scene.id, { status: 'generating', attempts: scene.attempts + 1, error: null, started_at: new Date(), updated_by: 'system' });
    try {
      const clip = await generateVideoClip(auth, { prompt: scene.prompt, images: scene.uses_product ? product.photos : [] });
      await sequelize.transaction(async (t) => {
        const document = await uploadDocumentService(
          generatedFile(`adegan-${scene.id}.mp4`, 'video/mp4', clip.buffer),
          { ...SYSTEM_FILE, user_id: content.user_id, ref_id: scene.id, ref_type: CONTENT_SCENE_FILE_REF_TYPE },
          t
        );
        if (scene.clip_file_id) await deleteDocumentService(scene.clip_file_id, 'system', t);
        await updateScene(
          scene.id,
          { status: 'done', clip_file_id: document.id, clip_url: document.file_url, model: clip.model, finished_at: new Date(), updated_by: 'system' },
          t
        );
      });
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

// storyboard dibuat sekali; buat ulang adegan / lanjutkan memakai storyboard yang sama
const ensureStoryboard = async (auth: MiddlewareAuth, context: GenerationContext): Promise<void> => {
  const { content } = context;
  if ((await findScenesByContent(content.id)).length > 0) return;

  const { guide, style_notes, music_prompt, scenes } = await planStoryboard(auth, context);
  await sequelize.transaction(async (t) => {
    await updateContent(content.id, { consistency_guide: guide, style_notes, music_prompt, updated_by: 'system' }, t);
    await createScenes(
      scenes.map((scene, index) => ({ ...scene, content_id: content.id, position: index + 1, created_by: 'system', updated_by: 'system' })),
      t
    );
  });
  content.style_notes = style_notes;
  content.music_prompt = music_prompt;
};

/** Video konten: storyboard, klip tiap adegan, dan backsound disambung menjadi satu video + pratinjaunya */
export const makeVideo = async (auth: MiddlewareAuth, context: GenerationContext): Promise<Omit<GeneratedContent, 'caption'>> => {
  const { content } = context;
  await ensureStoryboard(auth, context);
  const scenes = await generateSceneClips(auth, context);
  const music = await backsoundFor(auth, context);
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
  };
};
