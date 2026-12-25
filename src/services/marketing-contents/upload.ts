import type { Transaction } from 'sequelize';
import { resolveBranch, resolveOwnerId } from '../access/service';
import { uploadDocumentService } from '../documents/service';
import { resolvePostingAccounts } from '../marketing-publications/service';
import { invalid } from '../../utils/app-error';
import { feedCanvas, fitToCanvas, STORY_CANVAS } from './canvas';
import { generatedFile } from './context';
import { formatIdFor } from './formats';
import { MARKETING_CONTENT_FILE_REF_TYPE, MAX_CAPTION_LENGTH, type ContentMediaType, type ContentSlide } from './model';
import { createContent, findContentById } from './repository';
import { assertAccountsAccept, createContentPublications, groupByPlatform, parsePublishAt } from './targets';
import type { Requester, UploadContentInput } from './types';

// Story diposting satu per satu; jarak satu detik menjaga urutannya sama dengan urutan gambar
const STORY_GAP_MS = 1000;

const parseCaption = (value: unknown): string | null => {
  const caption = typeof value === 'string' ? value.trim() : '';
  if (caption.length > MAX_CAPTION_LENGTH) throw invalid('caption', `Maksimal ${MAX_CAPTION_LENGTH} karakter`);
  return caption || null;
};

const prepareImages = async (files: Express.Multer.File[], isStory: boolean): Promise<Buffer[]> => {
  const read = async <T>(index: number, task: Promise<T>): Promise<T> => {
    try {
      return await task;
    } catch {
      throw invalid('images', `Gambar ke-${index + 1} tidak bisa dibaca, pilih file lain`);
    }
  };
  const canvas = isStory ? STORY_CANVAS : await read(0, feedCanvas(files[0]!.buffer));
  const images: Buffer[] = [];
  for (const [index, file] of files.entries()) images.push(await read(index, fitToCanvas(file.buffer, canvas)));
  return images;
};

const saveImage = (id: string, name: string, buffer: Buffer, requester: Requester, t: Transaction) =>
  uploadDocumentService(
    generatedFile(`${name}-${id}.jpg`, 'image/jpeg', buffer),
    { user_id: requester.user_id, created_by: requester.email, updated_by: requester.email, ref_id: id, ref_type: MARKETING_CONTENT_FILE_REF_TYPE },
    t
  );

/**
 * Unggah Konten: gambar yang sudah jadi dijadwalkan tanpa AI, tanpa brief dan kategori. Postingan dengan beberapa
 * gambar menjadi slide; Story menjadi satu konten per gambar. Pengunggahnya sendiri yang menyiapkan gambar, jadi
 * kontennya langsung disetujui.
 */
export const uploadContentService = async (
  input: UploadContentInput,
  files: Express.Multer.File[],
  requester: Requester,
  t: Transaction
) => {
  const owner_id = await resolveOwnerId(requester, t);
  const { id: company_id } = await resolveBranch(requester, owner_id, input.company_id, t);
  if (input.placement !== 'feed' && input.placement !== 'story') throw invalid('placement', 'Pilih Postingan atau Story');
  if (files.length === 0) throw invalid('images', 'Pilih minimal satu gambar');

  const isStory = input.placement === 'story';
  const media_type: ContentMediaType = isStory ? 'story' : files.length > 1 ? 'carousel' : 'image';
  const accounts = await resolvePostingAccounts(input.account_ids, company_id, t);
  assertAccountsAccept(accounts, media_type);
  const caption = isStory ? null : parseCaption(input.caption);
  const publishAt = parsePublishAt(input.publish_at);
  const images = await prepareImages(files, isStory);

  const now = new Date();
  const createOne = async (group: ReturnType<typeof groupByPlatform>[number], pictures: Buffer[], scheduledAt: Date): Promise<string> => {
    const id = crypto.randomUUID();
    const slides: ContentSlide[] = [];
    if (media_type === 'carousel') {
      for (const [index, picture] of pictures.entries()) {
        const document = await saveImage(id, `slide-${index + 1}`, picture, requester, t);
        slides.push({ prompt: null, file_id: document.id, url: document.file_url });
      }
    }
    const cover = await saveImage(id, 'konten', pictures[0]!, requester, t);
    const content = await createContent(
      {
        id,
        brief_id: null,
        brief_version: null,
        category_id: null,
        platform_id: group.platform_id,
        format_id: await formatIdFor(group.platformName, media_type),
        prompt: '',
        media_type,
        slide_count: slides.length || null,
        slides,
        caption,
        status: 'approved',
        reviewed_at: now,
        reviewed_by: requester.email,
        finished_at: now,
        result_file_id: cover.id,
        result_url: cover.file_url,
        scheduled_at: publishAt && scheduledAt,
        user_id: requester.user_id,
        owner_id,
        company_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      t
    );
    await createContentPublications(content, group.accounts, scheduledAt, requester, t);
    return id;
  };

  const ids: string[] = [];
  const posts = isStory ? images.map((image) => [image]) : [images];
  for (const group of groupByPlatform(accounts)) {
    for (const [index, pictures] of posts.entries()) {
      const scheduledAt = new Date((publishAt ?? now).getTime() + index * STORY_GAP_MS);
      ids.push(await createOne(group, pictures, scheduledAt));
    }
  }
  return Promise.all(ids.map((id) => findContentById(id, t)));
};
