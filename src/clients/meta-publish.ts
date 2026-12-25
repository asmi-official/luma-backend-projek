import axios, { type AxiosError } from 'axios';
import logger from '../config/logger';
import { AppError } from '../utils/app-error';
import { facebookUrl, instagramUrl, REQUEST_TIMEOUT_MS, toAppError, type MetaErrorBody } from './meta';

/** Memposting konten ke Halaman Facebook dan akun Instagram: gambar, slide, Story, dan video */

/** Hasil posting: id post di platform dan link publiknya (bila bisa dibaca) */
export interface PublishedPost {
  id: string;
  permalink: string | null;
}

// upload gambar bisa lebih lama dari request biasa
const PUBLISH_TIMEOUT_MS = 90000;

// izin yang dibutuhkan untuk memposting, disebut di pesan saat Meta menolak karena izin kurang
const PUBLISH_PERMISSION = { Facebook: 'pages_manage_posts', Instagram: 'instagram_content_publish' } as const;

// error posting jadi pesan yang bisa dibaca pemilik bisnis (bukan error validasi field)
const publishError = (err: unknown, platform: 'Facebook' | 'Instagram'): AppError => {
  // 10 & 200-299 = izin kurang: token akun ini tidak membawa izin memposting
  const code = (err as AxiosError<MetaErrorBody>).response?.data?.error?.code ?? 0;
  if (code === 10 || (code >= 200 && code < 300)) {
    return new AppError(
      `${platform} menolak: akun ini belum memberi izin memposting (${PUBLISH_PERMISSION[platform]}). ` +
        'Buka Akun Sosial Media, klik Hubungkan ulang, lalu izinkan Luma membuat postingan.',
      400
    );
  }
  const appError = toAppError(err, platform);
  const message = appError.errors?.[0]?.message ?? appError.message;
  return new AppError(message, appError.statusCode >= 500 ? 502 : 400);
};

// ---------- Facebook Page ----------

interface FacebookTarget {
  pageId: string;
  accessToken: string;
}

const pagePath = ({ pageId }: FacebookTarget, edge: string) => facebookUrl(`/${encodeURIComponent(pageId)}/${edge}`);

// gambar diunggah langsung, tidak perlu alamat publik. published=false: hanya bahan untuk slide atau Story
const uploadFacebookPhoto = async (
  target: FacebookTarget,
  input: { image: Buffer; mimeType: string; published: boolean; caption?: string }
): Promise<{ id: string; post_id?: string }> => {
  const form = new FormData();
  form.append('source', new Blob([new Uint8Array(input.image)], { type: input.mimeType }), `konten.${input.mimeType.split('/')[1] ?? 'jpg'}`);
  if (input.caption !== undefined) form.append('caption', input.caption);
  form.append('published', String(input.published));
  form.append('access_token', target.accessToken);
  const { data } = await axios.post<{ id: string; post_id?: string }>(pagePath(target, 'photos'), form, {
    timeout: PUBLISH_TIMEOUT_MS,
    maxBodyLength: Infinity,
  });
  return data;
};

const uploadUnpublishedPhoto = async (target: FacebookTarget, image: Buffer): Promise<string> =>
  (await uploadFacebookPhoto(target, { image, mimeType: 'image/jpeg', published: false })).id;

/** Posting satu foto + caption ke Halaman Facebook */
export const publishFacebookPhoto = async (
  input: FacebookTarget & { image: Buffer; mimeType: string; caption: string }
): Promise<PublishedPost> => {
  try {
    const data = await uploadFacebookPhoto(input, { ...input, published: true });
    const postId = data.post_id ?? data.id;
    return { id: postId, permalink: `https://www.facebook.com/${postId}` };
  } catch (err) {
    throw publishError(err, 'Facebook');
  }
};

/** Posting beberapa foto (JPEG, urut) dalam satu postingan Halaman Facebook */
export const publishFacebookCarousel = async (input: FacebookTarget & { images: Buffer[]; caption: string }): Promise<PublishedPost> => {
  try {
    const form = new URLSearchParams({ message: input.caption, access_token: input.accessToken });
    for (const [index, image] of input.images.entries()) {
      const media_fbid = await uploadUnpublishedPhoto(input, image);
      form.append(`attached_media[${index}]`, JSON.stringify({ media_fbid }));
    }
    const { data } = await axios.post<{ id: string }>(pagePath(input, 'feed'), form, { timeout: PUBLISH_TIMEOUT_MS });
    return { id: data.id, permalink: `https://www.facebook.com/${data.id}` };
  } catch (err) {
    throw publishError(err, 'Facebook');
  }
};

/** Posting satu gambar (JPEG) sebagai Story Halaman Facebook; Story tidak punya caption maupun link tetap */
export const publishFacebookStory = async (input: FacebookTarget & { image: Buffer }): Promise<PublishedPost> => {
  try {
    const photo_id = await uploadUnpublishedPhoto(input, input.image);
    const { data } = await axios.post<{ success?: boolean; post_id?: string }>(
      pagePath(input, 'photo_stories'),
      new URLSearchParams({ photo_id, access_token: input.accessToken }),
      { timeout: PUBLISH_TIMEOUT_MS }
    );
    if (!data.success) throw new AppError('Facebook tidak menerbitkan Story ini, silakan coba ulang', 502);
    return { id: data.post_id ?? photo_id, permalink: null };
  } catch (err) {
    throw publishError(err, 'Facebook');
  }
};

// video Halaman diunggah ke host video Graph API (graph-video.facebook.com)
const facebookVideoUrl = (path: string) => facebookUrl(path).replace('://graph.', '://graph-video.');

/** Posting satu video + deskripsi ke Halaman Facebook (file diunggah langsung) */
export const publishFacebookVideo = async (input: {
  pageId: string;
  accessToken: string;
  video: Buffer;
  description: string;
}): Promise<PublishedPost> => {
  const form = new FormData();
  form.append('source', new Blob([new Uint8Array(input.video)], { type: 'video/mp4' }), 'konten.mp4');
  form.append('description', input.description);
  form.append('access_token', input.accessToken);
  try {
    const { data } = await axios.post<{ id: string }>(facebookVideoUrl(`/${encodeURIComponent(input.pageId)}/videos`), form, {
      timeout: PUBLISH_TIMEOUT_MS * 2,
      maxBodyLength: Infinity,
    });
    return { id: data.id, permalink: `https://www.facebook.com/${input.pageId}/videos/${data.id}` };
  } catch (err) {
    throw publishError(err, 'Facebook');
  }
};

// ---------- Instagram ----------

/** Akun Instagram Bisnis/Kreator. Instagram mengambil filenya sendiri, jadi setiap alamat wajib HTTPS publik */
interface InstagramTarget {
  igUserId: string;
  accessToken: string;
}

// token Instagram Login (awalan "IG") memakai graph.instagram.com, token Login Terpadu memakai graph.facebook.com
const igUrl = ({ accessToken }: InstagramTarget, path: string) => (accessToken.startsWith('IG') ? instagramUrl(path) : facebookUrl(path));
const igUserUrl = (target: InstagramTarget, edge: string) => igUrl(target, `/${encodeURIComponent(target.igUserId)}/${edge}`);

// Instagram memproses file dulu (container) sebelum bisa dipublikasikan; video lebih lama dari gambar
const IMAGE_WAIT = { label: 'gambar', intervalMs: 3000, maxPolls: 20 };
const VIDEO_WAIT = { label: 'video', intervalMs: 5000, maxPolls: 60 };
type ContainerWait = typeof IMAGE_WAIT;

/** Buat container lalu tunggu sampai selesai diproses Instagram */
const createContainer = async (target: InstagramTarget, params: Record<string, string | boolean>, wait: ContainerWait): Promise<string> => {
  const { data: container } = await axios.post<{ id: string }>(igUserUrl(target, 'media'), null, {
    params: { ...params, access_token: target.accessToken },
    timeout: PUBLISH_TIMEOUT_MS,
  });
  for (let poll = 0; ; poll += 1) {
    const { data: state } = await axios.get<{ status_code?: string; status?: string }>(igUrl(target, `/${container.id}`), {
      params: { fields: 'status_code,status', access_token: target.accessToken },
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (state.status_code === 'FINISHED' || (state.status_code === undefined && wait === IMAGE_WAIT)) return container.id;
    if (state.status_code === 'ERROR' || state.status_code === 'EXPIRED') {
      throw new AppError(`Instagram gagal memproses ${wait.label}: ${state.status ?? state.status_code}`, 400);
    }
    if (poll >= wait.maxPolls) throw new AppError(`Instagram terlalu lama memproses ${wait.label}, silakan coba ulang`, 504);
    await new Promise((resolve) => setTimeout(resolve, wait.intervalMs));
  }
};

const publishContainer = async (target: InstagramTarget, creation_id: string): Promise<PublishedPost> => {
  const { data: media } = await axios.post<{ id: string }>(igUserUrl(target, 'media_publish'), null, {
    params: { creation_id, access_token: target.accessToken },
    timeout: PUBLISH_TIMEOUT_MS,
  });
  // link post hanya pelengkap: posting tetap dianggap berhasil bila gagal dibaca
  try {
    const { data } = await axios.get<{ permalink?: string }>(igUrl(target, `/${media.id}`), {
      params: { fields: 'permalink', access_token: target.accessToken },
      timeout: REQUEST_TIMEOUT_MS,
    });
    return { id: media.id, permalink: data.permalink ?? null };
  } catch {
    logger.warn(`[instagram-publish] link post ${media.id} tidak bisa dibaca`);
    return { id: media.id, permalink: null };
  }
};

const publishToInstagram = async (target: InstagramTarget, prepare: () => Promise<string>): Promise<PublishedPost> => {
  try {
    return await publishContainer(target, await prepare());
  } catch (err) {
    throw publishError(err, 'Instagram');
  }
};

/** Posting satu gambar (JPEG) + caption ke feed */
export const publishInstagramImage = (input: InstagramTarget & { imageUrl: string; caption: string }): Promise<PublishedPost> =>
  publishToInstagram(input, () => createContainer(input, { image_url: input.imageUrl, caption: input.caption }, IMAGE_WAIT));

/** Posting 2 sampai 10 gambar (JPEG, urut) sebagai satu postingan slide */
export const publishInstagramCarousel = (input: InstagramTarget & { imageUrls: string[]; caption: string }): Promise<PublishedPost> =>
  publishToInstagram(input, async () => {
    const children: string[] = [];
    for (const image_url of input.imageUrls) children.push(await createContainer(input, { image_url, is_carousel_item: true }, IMAGE_WAIT));
    return createContainer(input, { media_type: 'CAROUSEL', children: children.join(','), caption: input.caption }, IMAGE_WAIT);
  });

/** Posting satu gambar (JPEG) sebagai Story; Instagram tidak menerima caption untuk Story */
export const publishInstagramStory = (input: InstagramTarget & { imageUrl: string }): Promise<PublishedPost> =>
  publishToInstagram(input, () => createContainer(input, { media_type: 'STORIES', image_url: input.imageUrl }, IMAGE_WAIT));

/** Posting satu video sebagai Reels, yang juga tampil di feed */
export const publishInstagramReel = (input: InstagramTarget & { videoUrl: string; caption: string }): Promise<PublishedPost> =>
  publishToInstagram(input, () =>
    createContainer(input, { media_type: 'REELS', video_url: input.videoUrl, caption: input.caption, share_to_feed: true }, VIDEO_WAIT)
  );
