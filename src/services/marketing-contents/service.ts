import { Transaction, OrderItem } from 'sequelize';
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
import { createContentReferences } from '../marketing-content-references/repository';
import { resolveUsableBrief } from '../marketing-briefs/service';
import { resolveContentCategory } from '../marketing-content-categories/service';
import { formatIdFor, parseMediaChoice } from './formats';
import { deleteScenesByContent, findSceneById, findScenesByContent, updateScene } from '../marketing-content-scenes/repository';
import { SCENE_MUSIC_LEVELS, type MarketingContentSceneCreationAttributes, type SceneMusicLevel } from '../marketing-content-scenes/model';
import { resumePublicationsAwaitingApproval } from '../marketing-publications/repository';
import { deleteDocumentService, deleteDocumentsService } from '../documents/service';
import { listContentMakers, resolveContentMaker } from '../mcp-connections/callback';
import { assertBranchAccess, branchScope, resolveOwnerId } from '../access/service';
import { OWNER_ROLE } from '../users/model';
import { ConflictError, NotFoundError, invalid } from '../../utils/app-error';
import { MARKETING_CONTENT_STATUSES, MAX_CAPTION_LENGTH, type MarketingContentCreationAttributes, type MarketingContentStatus } from './model';
import type MarketingContent from './model';
import { assertAccountsAccept, createContentPublications, groupByPlatform, parsePublishAt } from './targets';
import type { ContentListQuery, GenerateContentInput, RegenerateContentInput, Requester, UpdateContentInput, UpdateSceneInput } from './types';

// gambar referensi dikirim ke AI sebagai base64, jadi jumlahnya dibatasi
export const MAX_REFERENCES = 3;
const MAX_PROMPT_LENGTH = 2000;

const parsePrompt = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim()) throw invalid('prompt', 'Perintah untuk AI wajib diisi');
  const prompt = value.trim();
  if (prompt.length > MAX_PROMPT_LENGTH) throw invalid('prompt', `Maksimal ${MAX_PROMPT_LENGTH} karakter`);
  return prompt;
};

/**
 * Aset Pustaka Aset untuk referensi gaya editing (dipakai form jadwal tayang): maksimal MAX_REFERENCES,
 * milik cabang yang sama, dan video wajib punya pratinjau (frame yang dibaca AI). Mengembalikan id urut sesuai input.
 */
export const resolveReferenceAssetIds = async (value: unknown, company_id: string | null, t: Transaction): Promise<string[]> => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) {
    throw invalid('reference_asset_ids', 'Referensi harus berupa daftar id aset');
  }
  const ids = [...new Set((value as string[]).map((id) => id.trim()).filter(Boolean))];
  if (ids.length > MAX_REFERENCES) throw invalid('reference_asset_ids', `Maksimal ${MAX_REFERENCES} referensi`);

  const assets = await findAssetsByIds(ids, company_id, t);
  if (assets.length !== ids.length) throw invalid('reference_asset_ids', 'Sebagian aset referensi tidak ditemukan');
  const withoutPreview = assets.find((asset) => asset.media_type === 'video' && !asset.thumbnail_url);
  if (withoutPreview) {
    throw invalid('reference_asset_ids', `Video ${withoutPreview.name} belum punya pratinjau, unggah ulang videonya untuk dipakai sebagai referensi`);
  }
  return ids;
};

const getOwnedContent = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  const owner_id = await resolveOwnerId(requester, t);
  const content = await findContentById(id, t);
  if (!content || content.owner_id !== owner_id) throw new NotFoundError('Konten tidak ditemukan');
  await assertBranchAccess(requester, content.company_id, t, 'Konten tidak ditemukan');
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
  // cabang konten mengikuti brief-nya
  const brief = await resolveUsableBrief(input.brief_id, requester, t);
  const { owner_id, company_id } = brief;

  const accounts = await resolvePostingAccounts(input.account_ids, company_id, t);
  const category = await resolveContentCategory(input, { owner_id, company_id }, requester, t);
  // kosong = AI memilih ide sendiri saat membuat konten
  const prompt = input.prompt === undefined || input.prompt === null || !String(input.prompt).trim() ? '' : parsePrompt(input.prompt);
  const referenceIds = await resolveReferenceAssetIds(input.reference_asset_ids, company_id, t);
  const media = parseMediaChoice(input);

  assertAccountsAccept(accounts, media.media_type);
  const publishAt = parsePublishAt(input.publish_at);
  const maker = await resolveContentMaker(input, owner_id, media.media_type, t);
  if (!maker.mcp_connection_id && !maker.is_manual) await assertAIReady(owner_id, requester);

  const contentIds: string[] = [];
  for (const { platform_id, platformName, accounts: platformAccounts } of groupByPlatform(accounts)) {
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
        ...maker,
        user_id: requester.user_id,
        owner_id,
        company_id,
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
    await createContentPublications(content, platformAccounts, publishAt ?? new Date(), requester, t);
    contentIds.push(content.id);
  }

  return Promise.all(contentIds.map((id) => findContentById(id, t)));
};

/** AI milik Owner yang bisa dipilih di "Dibuat oleh" */
export const getContentMakersService = async (requester: Requester, t: Transaction) =>
  listContentMakers(await resolveOwnerId(requester, t));

export const getAllContentsService = async (
  requester: { user_id: string; role: string },
  query: ContentListQuery,
  order: OrderItem[],
  page: number,
  limit: number,
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const scope = await branchScope(requester, owner_id, query.company_id, t);
  const where = { ...scope };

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
  // jumlah per status untuk seluruh konten cabang itu, tidak ikut filter
  const countByStatus = await countContentsByStatus(scope, t);
  return { rows, count, countByStatus };
};

export const getContentByIdService = async (id: string, requester: { user_id: string; role: string }, t: Transaction) => {
  return getOwnedContent(id, requester, t);
};

export const updateContentService = async (id: string, input: UpdateContentInput, requester: Requester, t: Transaction) => {
  const content = await getOwnedContent(id, requester, t);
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
  const content = await getOwnedContent(id, requester, t);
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

const removeSlides = (content: MarketingContent, deleted_by: string, t: Transaction) =>
  deleteDocumentsService(content.slides.flatMap((slide) => slide.file_id ?? []), deleted_by, t);

// gambar yang diunggah sendiri tidak punya brief dan perintah, jadi tidak ada yang bisa dikerjakan AI
const assertMadeByAI = (content: MarketingContent) => {
  if (!content.brief_id) throw invalid('status', 'Konten ini diunggah sendiri. Untuk mengganti gambarnya, hapus lalu unggah lagi.');
};

// konten masuk antrean lagi tanpa membuang adegan atau slide yang sudah jadi (lanjutkan / sambung ulang)
const requeueContent = (id: string, updated_by: string, t: Transaction) =>
  updateContent(
    id,
    { status: 'queued', error: null, started_at: null, finished_at: null, reviewed_at: null, reviewed_by: null, updated_by },
    t
  );

const getOwnedVideoScene = async (id: string, sceneId: string, requester: Requester, t: Transaction) => {
  const content = await getOwnedContent(id, requester, t);
  assertNotRunning(content);
  if (content.media_type !== 'video') throw invalid('media_type', 'Hanya konten video yang punya adegan');
  const scene = await findSceneById(sceneId, t);
  if (!scene || scene.content_id !== id) throw new NotFoundError('Adegan tidak ditemukan');
  return { content, scene, owner_id: content.owner_id };
};

/** Lanjutkan video atau slide: hanya adegan / slide yang belum jadi yang dibuat */
export const resumeContentService = async (id: string, requester: Requester, t: Transaction) => {
  const content = await getOwnedContent(id, requester, t);
  assertNotRunning(content);
  if (content.media_type !== 'video' && content.media_type !== 'carousel') {
    throw invalid('media_type', 'Hanya konten video dan slide yang bisa dilanjutkan');
  }
  assertMadeByAI(content);
  await assertAIReady(content.owner_id, requester);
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
  const content = await getOwnedContent(id, requester, t);
  assertNotRunning(content);
  assertMadeByAI(content);
  await assertAIReady(content.owner_id, requester);

  // video dibuat ulang dari awal: storyboard, adegan, backsound, dan caption baru
  if (content.media_type === 'video') {
    await removeScenes(id, requester.email, t);
    if (content.music_file_id) await deleteDocumentService(content.music_file_id, requester.email, t);
  }

  await removeSlides(content, requester.email, t);

  await updateContent(
    id,
    {
      slides: [],
      evaluation: null,
      // AI milik Owner dipanggil lagi
      mcp_called_at: null,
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

/** Hapus konten beserta semua filenya */
export const discardContent = async (content: MarketingContent, deleted_by: string, t: Transaction) => {
  if (content.result_file_id) await deleteDocumentService(content.result_file_id, deleted_by, t);
  if (content.thumbnail_file_id) await deleteDocumentService(content.thumbnail_file_id, deleted_by, t);
  if (content.music_file_id) await deleteDocumentService(content.music_file_id, deleted_by, t);
  await removeScenes(content.id, deleted_by, t);
  await removeSlides(content, deleted_by, t);
  await deleteContent(content.id, deleted_by, t);
};

export const deleteContentService = async (id: string, requester: Requester, t: Transaction) => {
  const content = await getOwnedContent(id, requester, t);

  // tayang yang menunggu konten ini tidak bisa diposting lagi
  await skipPendingPublicationsOfContent(id, 'Konten dihapus sebelum jam tayang', requester.email, t);
  await discardContent(content, requester.email, t);
};
