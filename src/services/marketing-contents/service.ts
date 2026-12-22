import { Transaction, WhereOptions, OrderItem } from 'sequelize';
import {
  createContent,
  findAllContents,
  findContentById,
  countContentsByStatus,
  updateContent,
  deleteContent,
} from './repository';
import { findAssetsByIds } from '../marketing-assets/repository';
import { findCredentialWithKey } from '../ai-connector/repository';
import { resolvePostingAccounts, skipPendingPublicationsOfContent } from '../marketing-publications/service';
import MarketingPublication from '../marketing-publications/model';
import { createContentReferences } from '../marketing-content-references/repository';
import { findBriefById } from '../marketing-briefs/repository';
import { resolveContentCategory } from '../marketing-content-categories/service';
import { formatIdFor, parseMediaChoice } from './formats';
import { deleteScenesByContent, findSceneById, findScenesByContent, updateScene } from '../marketing-content-scenes/repository';
import { SCENE_MUSIC_LEVELS, type MarketingContentSceneCreationAttributes, type SceneMusicLevel } from '../marketing-content-scenes/model';
import { resumePublicationsAwaitingApproval } from '../marketing-publications/repository';
import { deleteDocumentService } from '../documents/service';
import { resolveOwnerId } from '../products/service';
import { OWNER_ROLE } from '../users/model';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/app-error';
import { MARKETING_CONTENT_STATUSES, type MarketingContentCreationAttributes, type MarketingContentStatus } from './model';
import type MarketingContent from './model';
import type { ContentListQuery, GenerateContentInput, RegenerateContentInput, Requester, UpdateContentInput, UpdateSceneInput } from './types';

// gambar referensi dikirim ke AI sebagai base64, jadi jumlahnya dibatasi
export const MAX_REFERENCES = 3;
const MAX_PROMPT_LENGTH = 2000;
const MAX_PUBLISH_AHEAD_DAYS = 60; // Buat Konten boleh dijadwalkan sejauh ini
const MAX_CAPTION_LENGTH = 2200; // batas caption Instagram & TikTok

const invalid = (field: string, message: string) => new BadRequestError('Validasi gagal', [{ field, message }]);

const parsePrompt = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim()) throw invalid('prompt', 'Perintah untuk AI wajib diisi');
  const prompt = value.trim();
  if (prompt.length > MAX_PROMPT_LENGTH) throw invalid('prompt', `Maksimal ${MAX_PROMPT_LENGTH} karakter`);
  return prompt;
};

/**
 * Aset Pustaka Aset untuk referensi gaya editing (dipakai form jadwal tayang): maksimal MAX_REFERENCES,
 * milik bisnis ini, dan video wajib punya pratinjau (frame yang dibaca AI). Mengembalikan id urut sesuai input.
 */
export const resolveReferenceAssetIds = async (value: unknown, owner_id: string, t: Transaction): Promise<string[]> => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
    throw invalid('reference_asset_ids', 'Referensi harus berupa daftar id aset');
  }
  const ids = [...new Set((value as string[]).map((id) => id.trim()).filter(Boolean))];
  if (ids.length > MAX_REFERENCES) throw invalid('reference_asset_ids', `Maksimal ${MAX_REFERENCES} referensi`);

  const assets = await findAssetsByIds(ids, owner_id, t);
  if (assets.length !== ids.length) throw invalid('reference_asset_ids', 'Sebagian aset referensi tidak ditemukan');
  const withoutPreview = assets.find((asset) => asset.media_type === 'video' && !asset.thumbnail_url);
  if (withoutPreview) {
    throw invalid('reference_asset_ids', `Video ${withoutPreview.name} belum punya pratinjau, unggah ulang videonya untuk dipakai sebagai referensi`);
  }
  return ids;
};

const getOwnedContent = async (id: string, owner_id: string, t: Transaction) => {
  const content = await findContentById(id, t);
  if (!content || content.owner_id !== owner_id) throw new NotFoundError('Konten tidak ditemukan');
  return content;
};

const assertNotRunning = (content: MarketingContent) => {
  if (content.status === 'queued' || content.status === 'generating') {
    throw new ConflictError('Konten sedang dibuat AI', [{ field: 'status', message: 'Tunggu sampai AI selesai membuat konten ini' }]);
  }
};

// AI bisnis harus sudah tersambung; Owner yang belum menyambungkan dibuatkan akun otomatis oleh worker
const assertAIReady = async (owner_id: string, requester: Requester) => {
  if (requester.role === OWNER_ROLE) return;
  if (!(await findCredentialWithKey(owner_id))) {
    throw invalid('ai_connector', 'Luma AI bisnis ini belum tersambung. Minta Owner membuka menu AI Connect sekali.');
  }
};

/**
 * Buat Konten dari menu Konten (tanpa jadwal): satu konten per platform dari akun yang dipilih (format mengikuti
 * platform), plus satu tayang per akun. Worker membuat kontennya, lalu penerbit menayangkannya saat publish_at
 * (kosong = segera setelah jadi). Akun otomatis langsung diposting; akun manual menunggu disetujui.
 */
export const generateContentService = async (input: GenerateContentInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);

  if (typeof input.brief_id !== 'string' || !input.brief_id.trim()) throw invalid('brief_id', 'Brief wajib dipilih');
  const brief = await findBriefById(input.brief_id.trim(), t);
  if (!brief || brief.owner_id !== owner_id) throw invalid('brief_id', 'Brief tidak ditemukan');
  if (!brief.is_active) throw invalid('brief_id', `Brief ${brief.brand_name} sedang nonaktif`);
  // tanpa warna brand, AI cenderung meniru warna gambar referensi
  if (brief.brand_colors.length === 0) {
    throw invalid('brief_id', `Isi Warna Brand di brief ${brief.brand_name} dulu: gambar AI memakai warna itu`);
  }

  const accounts = await resolvePostingAccounts(input.account_ids, owner_id, t);
  const category = await resolveContentCategory(input, owner_id, requester, t);
  // kosong = AI memilih ide sendiri saat membuat konten
  const prompt = input.prompt === undefined || input.prompt === null || !String(input.prompt).trim() ? '' : parsePrompt(input.prompt);
  const referenceIds = await resolveReferenceAssetIds(input.reference_asset_ids, owner_id, t);
  const media = parseMediaChoice(input);

  let publishAt: Date | null = null;
  if (input.publish_at) {
    publishAt = new Date(input.publish_at);
    if (Number.isNaN(publishAt.getTime())) throw invalid('publish_at', 'Waktu tayang tidak valid');
    if (publishAt.getTime() < Date.now() - 60 * 1000) throw invalid('publish_at', 'Waktu tayang sudah lewat, pilih waktu yang akan datang');
    if (publishAt.getTime() > Date.now() + MAX_PUBLISH_AHEAD_DAYS * 24 * 60 * 60 * 1000) {
      throw invalid('publish_at', `Waktu tayang maksimal ${MAX_PUBLISH_AHEAD_DAYS} hari ke depan`);
    }
  }

  await assertAIReady(owner_id, requester);

  // satu konten per platform: format & gaya caption mengikuti platformnya
  const byPlatform = new Map<string, typeof accounts>();
  for (const account of accounts) byPlatform.set(account.platform_id, [...(byPlatform.get(account.platform_id) ?? []), account]);

  const contentIds: string[] = [];
  for (const [platform_id, platformAccounts] of byPlatform) {
    const platformName = (platformAccounts[0]?.get('platform') as { value_param: string } | null)?.value_param ?? '';
    const content = await createContent(
      {
        brief_id: brief.id,
        brief_version: brief.version,
        platform_id,
        format_id: await formatIdFor(platformName, media.media_type),
        category_id: category.id,
        prompt,
        ...media,
        brand_colors: brief.brand_colors,
        status: 'queued',
        scheduled_at: publishAt,
        user_id: requester.user_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    await createContentReferences(
      referenceIds.map((asset_id, position) => ({ content_id: content.id, asset_id, position, created_by: requester.email })),
      t
    );
    // tayang "segera": jam tayangnya sekarang, penerbit menunggu sampai konten selesai dibuat
    await MarketingPublication.bulkCreate(
      platformAccounts.map((account) => ({
        content_id: content.id,
        social_account_id: account.id,
        scheduled_at: publishAt ?? new Date(),
        user_id: requester.user_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      })),
      { transaction: t }
    );
    contentIds.push(content.id);
  }

  return Promise.all(contentIds.map((id) => findContentById(id, t)));
};

export const getAllContentsService = async (
  requester: { user_id: string; role: string },
  query: ContentListQuery,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction
) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const where: WhereOptions = { owner_id };

  if (query.status) {
    const statuses = query.status.split(',').map((status) => status.trim());
    const wrong = statuses.find((status) => !MARKETING_CONTENT_STATUSES.includes(status as MarketingContentStatus));
    if (wrong) throw invalid('status', `Status "${wrong}" tidak dikenal`);
    Object.assign(where, { status: statuses });
  }
  if (query.platform_id) Object.assign(where, { platform_id: query.platform_id });
  if (query.category_id) Object.assign(where, { category_id: query.category_id });
  if (query.brief_id) Object.assign(where, { brief_id: query.brief_id });
  if (query.schedule_id) Object.assign(where, { schedule_id: query.schedule_id });

  const { rows, count } = await findAllContents(where, order, page, limit, t);
  // jumlah per status untuk seluruh konten bisnis, tidak ikut filter
  const countByStatus = await countContentsByStatus(owner_id, t);
  return { rows, count, countByStatus };
};

export const getContentByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  return getOwnedContent(id, owner_id, t);
};

export const updateContentService = async (id: string, input: UpdateContentInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);
  assertNotRunning(content);
  if (content.status === 'failed') throw invalid('caption', 'Konten gagal dibuat, buat ulang dulu');

  const changes: Partial<MarketingContentCreationAttributes> = {};
  if (input.caption !== undefined) {
    if (input.caption !== null && typeof input.caption !== 'string') throw invalid('caption', 'Caption harus berupa teks');
    const caption = (input.caption ?? '').trim();
    if (!caption) throw invalid('caption', 'Caption wajib diisi');
    if (caption.length > MAX_CAPTION_LENGTH) throw invalid('caption', `Maksimal ${MAX_CAPTION_LENGTH} karakter`);
    changes.caption = caption;
  }

  await updateContent(id, { ...changes, updated_by: requester.email }, t);
  return findContentById(id, t);
};

// setujui / tolak hasil AI. Hasil yang sudah ditinjau boleh diubah keputusannya
export const reviewContentService = async (id: string, decision: 'approved' | 'rejected', requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);
  if (!['draft', 'approved', 'rejected'].includes(content.status)) {
    throw new ConflictError('Konten belum siap ditinjau', [{ field: 'status', message: 'Hanya konten yang sudah selesai dibuat yang bisa disetujui atau ditolak' }]);
  }

  await updateContent(id, { status: decision, reviewed_at: new Date(), reviewed_by: requester.email, updated_by: requester.email }, t);
  if (decision === 'approved') await resumePublicationsAwaitingApproval(id, requester.email, t);
  return findContentById(id, t);
};

// masuk antrean lagi; gambar lama diganti worker setelah gambar baru berhasil dibuat
// klip adegan beserta filenya dibuang: video dibuat dari storyboard baru
const removeScenes = async (content_id: string, deleted_by: string, t: Transaction) => {
  for (const scene of await findScenesByContent(content_id, t)) {
    if (scene.clip_file_id) await deleteDocumentService(scene.clip_file_id, deleted_by, t);
  }
  await deleteScenesByContent(content_id, t);
};

// konten masuk antrean lagi tanpa membuang adegan yang sudah jadi (lanjutkan / sambung ulang)
const requeueContent = (id: string, updated_by: string, t: Transaction) =>
  updateContent(
    id,
    { status: 'queued', error: null, started_at: null, finished_at: null, reviewed_at: null, reviewed_by: null, updated_by },
    t
  );

const getOwnedVideoScene = async (id: string, sceneId: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);
  assertNotRunning(content);
  if (content.media_type !== 'video') throw invalid('media_type', 'Hanya konten video yang punya adegan');
  const scene = await findSceneById(sceneId, t);
  if (!scene || scene.content_id !== id) throw new NotFoundError('Adegan tidak ditemukan');
  return { content, scene, owner_id };
};

/** Lanjutkan video: hanya adegan yang gagal / belum jadi yang dibuat, lalu klipnya disambung ulang */
export const resumeContentService = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);
  assertNotRunning(content);
  if (content.media_type !== 'video') throw invalid('media_type', 'Hanya konten video yang bisa dilanjutkan');
  await assertAIReady(owner_id, requester);
  await requeueContent(id, requester.email, t);
  return findContentById(id, t);
};

const MAX_SCENE_TEXT = 150;
const MAX_SCENE_DIALOG = 300;

/**
 * Ubah teks layar, dialog, dan/atau tingkat backsound satu adegan. Dialog baru = klip adegan itu dibuat ulang (prompt-nya
 * ikut diganti); teks layar / tingkat backsound saja = video cukup disambung ulang tanpa memakai kuota video maupun musik.
 */
export const updateSceneService = async (id: string, sceneId: string, input: UpdateSceneInput, requester: Requester, t: Transaction) => {
  const { content, scene, owner_id } = await getOwnedVideoScene(id, sceneId, requester, t);
  const changes: Partial<MarketingContentSceneCreationAttributes> = { updated_by: requester.email };

  if (input.on_screen_text !== undefined) {
    const text = typeof input.on_screen_text === 'string' ? input.on_screen_text.trim() : '';
    if (text.length > MAX_SCENE_TEXT) throw invalid('on_screen_text', `Maksimal ${MAX_SCENE_TEXT} karakter`);
    changes.on_screen_text = text || null;
  }
  if (input.music_level !== undefined) {
    if (!SCENE_MUSIC_LEVELS.includes(input.music_level as SceneMusicLevel)) throw invalid('music_level', 'Tingkat backsound harus penuh, pelan, atau tanpa musik');
    changes.music_level = input.music_level as SceneMusicLevel;
  }
  if (input.dialog !== undefined) {
    const dialog = typeof input.dialog === 'string' ? input.dialog.trim() : '';
    if (dialog.length > MAX_SCENE_DIALOG) throw invalid('dialog', `Maksimal ${MAX_SCENE_DIALOG} karakter`);
    if ((dialog || null) !== scene.dialog) {
      // ucapan lama di prompt diganti yang baru; adegan dibuat ulang supaya suaranya ikut berubah
      const base = scene.dialog ? scene.prompt.split(`"${scene.dialog}"`).join(dialog ? `"${dialog}"` : '') : scene.prompt;
      changes.dialog = dialog || null;
      changes.prompt = dialog && !base.includes(`"${dialog}"`) ? `${base} Dialogue in Indonesian: "${dialog}"` : base;
      changes.status = 'pending';
      await assertAIReady(owner_id, requester);
    }
  }

  await updateScene(sceneId, changes, t);
  await requeueContent(content.id, requester.email, t);
  return findContentById(id, t);
};

/** Buat ulang klip satu adegan (mis. hasilnya kurang bagus), lalu video disambung ulang */
export const regenerateSceneService = async (id: string, sceneId: string, requester: Requester, t: Transaction) => {
  const { content, owner_id } = await getOwnedVideoScene(id, sceneId, requester, t);
  await assertAIReady(owner_id, requester);
  await updateScene(sceneId, { status: 'pending', error: null, updated_by: requester.email }, t);
  await requeueContent(content.id, requester.email, t);
  return findContentById(id, t);
};

export const regenerateContentService = async (id: string, input: RegenerateContentInput, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);
  assertNotRunning(content);
  await assertAIReady(owner_id, requester);

  // video dibuat ulang dari awal: storyboard, adegan, backsound, dan caption baru
  if (content.media_type === 'video') {
    await removeScenes(id, requester.email, t);
    if (content.music_file_id) await deleteDocumentService(content.music_file_id, requester.email, t);
  }

  await updateContent(
    id,
    {
      ...(input.prompt !== undefined && { prompt: parsePrompt(input.prompt) }),
      ...(content.media_type === 'video' && { consistency_guide: null, caption: null, music_prompt: null, music_file_id: null, music_url: null }),
      status: 'queued',
      error: null,
      started_at: null,
      finished_at: null,
      reviewed_at: null,
      reviewed_by: null,
      updated_by: requester.email,
    },
    t
  );
  return findContentById(id, t);
};

export const deleteContentService = async (id: string, requester: Requester, t: Transaction) => {
  const { owner_id } = await resolveOwnerId(requester, t);
  const content = await getOwnedContent(id, owner_id, t);

  if (content.result_file_id) await deleteDocumentService(content.result_file_id, requester.email, t);
  if (content.thumbnail_file_id) await deleteDocumentService(content.thumbnail_file_id, requester.email, t);
  if (content.music_file_id) await deleteDocumentService(content.music_file_id, requester.email, t);
  await removeScenes(id, requester.email, t);
  // tayang yang menunggu konten ini tidak bisa diposting lagi
  await skipPendingPublicationsOfContent(id, 'Konten dihapus sebelum jam tayang', requester.email, t);
  await deleteContent(id, requester.email, t);
};
