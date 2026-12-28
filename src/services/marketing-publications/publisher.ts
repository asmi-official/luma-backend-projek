import sequelize from '../../databases';
import logger from '../../config/logger';
import {
  publishFacebookCarousel,
  publishFacebookPhoto,
  publishFacebookStory,
  publishFacebookVideo,
  publishInstagramCarousel,
  publishInstagramImage,
  publishInstagramReel,
  publishInstagramStory,
  type PublishedPost,
} from '../../clients/meta-publish';
import { publishTikTokVideo } from '../../clients/tiktok';
import { imageToVideo } from './video';
import { approvedTikTokSettings, TIKTOK_SETTINGS_REASON, type TikTokSettings } from './tiktok-settings';
import { NOT_APPROVED_REASON, postsAutomatically } from './channels';
import { notifyPublications } from '../notifications/events';
import { failStalePublishing, findPublicationById, updatePublication } from './repository';
import { findContentById } from '../marketing-contents/repository';
import { getUsableAccessTokenService } from '../marketing-social-accounts/service';
import { readDocumentFile } from '../documents/service';
import { getPublicBaseUrl } from '../../utils/public-url';
import { AppError } from '../../utils/app-error';
import type MarketingContent from '../marketing-contents/model';

/**
 * Memposting satu tayang yang jatuh tempo (dipanggil worker marketing-publisher). Akun otomatis langsung
 * diposting begitu kontennya jadi (tanpa persetujuan). Akun manual (atau platform yang belum didukung API)
 * menunggu kontennya disetujui, lalu ditandai "manual": pemilik mengunggah sendiri dari menu Jadwal Tayang.
 * Akun TikTok baru diposting setelah pengguna mengisi pengaturannya (lihat tiktok-settings.ts).
 * Slide dan Story diposting ke Facebook dan Instagram saja (lihat assertAccountsAccept).
 * Konten gambar: Facebook foto, Instagram foto, TikTok video pendek dari gambarnya. Konten video: Facebook video
 * Halaman, Instagram Reels, TikTok video apa adanya.
 */

// server yang mati lama tidak memposting konten basi: tayang otomatis yang terlambat lebih dari ini dilewati
const LATE_LIMIT_MS = 6 * 60 * 60 * 1000;

type AccountLike = {
  id: string;
  account_name?: string;
  external_id?: string | null;
  publish_mode: string;
  platform?: { value_param: string } | null;
};

interface PublishInput {
  account: AccountLike;
  externalId: string;
  accessToken: string;
  content: MarketingContent;
  media: Buffer; // file gambar, atau MP4 untuk konten video
  mimeType: string;
  tiktokSettings: TikTokSettings | null;
}

const detectMime = (buffer: Buffer, mediaType: string): string => {
  if (mediaType === 'video') return 'video/mp4';
  return buffer[0] === 0xff && buffer[1] === 0xd8 ? 'image/jpeg' : buffer[0] === 0x89 && buffer[1] === 0x50 ? 'image/png' : 'image/webp';
};

/** Alamat publik file Luma: Instagram mengambil gambar sendiri dari internet */
const publicFileUrl = (fileUrl: string): string => {
  const base = getPublicBaseUrl();
  if (!base) {
    throw new AppError('Instagram mengambil file dari alamat publik HTTPS: isi PUBLIC_BASE_URL di .env (atau jalankan tunnel)', 400);
  }
  return new URL(new URL(fileUrl).pathname, `${base}/`).toString();
};

const slideFiles = (content: MarketingContent): Buffer[] =>
  content.slides.map((slide, index) => {
    const file = slide.url ? readDocumentFile(slide.url) : null;
    if (!file) throw new AppError(`File slide ${index + 1} tidak ditemukan di server`, 400);
    return file;
  });

// posting per platform (value_param SOCIAL_PLATFORMS, huruf kecil). Platform lain = unggah manual
const PUBLISHERS: Record<string, (input: PublishInput) => Promise<PublishedPost>> = {
  facebook: ({ externalId: pageId, accessToken, content, media, mimeType }) => {
    const caption = content.caption ?? '';
    switch (content.media_type) {
      case 'video':
        return publishFacebookVideo({ pageId, accessToken, video: media, description: caption });
      case 'carousel':
        return publishFacebookCarousel({ pageId, accessToken, images: slideFiles(content), caption });
      case 'story':
        return publishFacebookStory({ pageId, accessToken, image: media });
      default:
        return publishFacebookPhoto({ pageId, accessToken, image: media, mimeType, caption });
    }
  },
  instagram: ({ externalId: igUserId, accessToken, content, mimeType }) => {
    const caption = content.caption ?? '';
    const url = publicFileUrl(content.result_url ?? '');
    if (content.media_type === 'video') return publishInstagramReel({ igUserId, accessToken, videoUrl: url, caption });
    if (content.media_type === 'carousel') {
      const imageUrls = content.slides.map((slide) => publicFileUrl(slide.url ?? ''));
      return publishInstagramCarousel({ igUserId, accessToken, imageUrls, caption });
    }
    if (mimeType !== 'image/jpeg') throw new AppError('Instagram hanya menerima gambar JPEG; buat ulang kontennya', 400);
    if (content.media_type === 'story') return publishInstagramStory({ igUserId, accessToken, imageUrl: url });
    return publishInstagramImage({ igUserId, accessToken, imageUrl: url, caption });
  },
  tiktok: async ({ accessToken, content, media, tiktokSettings }) => {
    if (!tiktokSettings) throw new AppError(TIKTOK_SETTINGS_REASON, 400);
    return publishTikTokVideo({
      accessToken,
      // konten gambar diubah jadi video pendek; konten video diunggah apa adanya
      video: content.media_type === 'video' ? media : await imageToVideo(media),
      options: tiktokSettings,
    });
  },
};

/**
 * Alasan konten belum bisa ditayangkan saat jam tayang tiba. Akun otomatis tidak menunggu persetujuan
 * (konten "draft" tetap diposting, mis. konten yang dipakai bersama akun manual); akun manual menunggu.
 */
const notReadyReason = (content: MarketingContent | null, auto: boolean): string | null => {
  if (!content) return 'Konten tayang ini sudah dihapus';
  switch (content.status) {
    case 'approved':
      return content.result_url ? null : 'Gambar konten tidak ditemukan';
    case 'draft':
      return auto ? (content.result_url ? null : 'Gambar konten tidak ditemukan') : NOT_APPROVED_REASON;
    case 'rejected':
      return 'Konten ditolak dan belum dibuat ulang sampai jam tayang';
    case 'failed':
      return `Konten gagal dibuat AI${content.error ? `: ${content.error}` : ''}`;
    default:
      return 'Konten belum selesai dibuat AI sampai jam tayang';
  }
};

const errorMessage = (err: unknown): string => {
  if (err instanceof AppError) return err.errors?.[0]?.message ?? err.message;
  return err instanceof Error ? err.message : 'Posting gagal';
};

export const publishPublication = async (id: string): Promise<void> => {
  const publication = await findPublicationById(id);
  if (!publication) return;
  const account = publication.get('account') as AccountLike | null;
  const channel = account ? [account.platform?.value_param, account.account_name].filter(Boolean).join(' ') : null;
  const fail = async (status: 'skipped' | 'failed', error: string) => {
    await updatePublication(id, { status, error, updated_by: 'system' });
    await notifyPublications([publication], channel, error);
  };

  try {
    if (!account) {
      await fail('skipped', 'Akun sosial media sudah dihapus');
      return;
    }
    const platform = account.platform?.value_param.trim().toLowerCase() ?? '';
    const publish = PUBLISHERS[platform];
    const auto = postsAutomatically(account) && publish !== undefined;

    const content = publication.content_id ? await findContentById(publication.content_id) : null;
    const reason = notReadyReason(content, auto);
    if (reason || !content) {
      await fail('skipped', reason ?? 'Konten tidak ditemukan');
      return;
    }

    // akun manual: konten sudah disetujui, pemilik mengunggah sendiri (kapan pun, tidak ada batas terlambat)
    if (!auto) {
      await updatePublication(id, { status: 'manual', error: null, updated_by: 'system' });
      return;
    }
    if (Date.now() - publication.scheduled_at.getTime() > LATE_LIMIT_MS) {
      await fail('skipped', 'Terlewat: server tidak berjalan saat jam tayang');
      return;
    }

    const tiktokSettings = approvedTikTokSettings(publication, content.result_url);
    if (platform === 'tiktok' && !tiktokSettings) {
      await fail('skipped', TIKTOK_SETTINGS_REASON);
      return;
    }

    const media = readDocumentFile(content.result_url ?? '');
    if (!media) throw new AppError(`File ${content.media_type === 'video' ? 'video' : 'gambar'} konten tidak ditemukan di server`, 400);

    // token dibaca (dan diperpanjang bila hampir habis) dalam transaksi singkat, sebelum memanggil platform
    const t = await sequelize.transaction();
    let accessToken: string;
    try {
      accessToken = await getUsableAccessTokenService(account.id, t);
      await t.commit();
    } catch (err) {
      await t.rollback();
      throw err;
    }

    const post = await publish({
      account,
      externalId: account.external_id ?? '',
      accessToken,
      content,
      media,
      mimeType: detectMime(media, content.media_type),
      tiktokSettings,
    });
    await updatePublication(id, {
      status: 'published',
      external_post_id: post.id,
      permalink: post.permalink,
      error: null,
      published_at: new Date(),
      updated_by: 'system',
    });
    await notifyPublications([publication], channel, null);
    logger.info(`[publisher] tayang ${id} terposting (${post.id})`);
  } catch (err) {
    const message = errorMessage(err);
    logger.error(`[publisher] tayang ${id} gagal: ${message}`);
    await fail('failed', message);
  }
};

const INTERRUPTED_REASON = 'Proses posting terputus. Cek akun sosial media sebelum mencoba ulang.';

/** Tayang yang terputus karena server mati di tengah posting. Balasannya jumlah yang ditandai gagal */
export const failInterruptedPublications = async (updatedBefore: Date): Promise<number> => {
  const publications = await failStalePublishing(updatedBefore, INTERRUPTED_REASON);
  await notifyPublications(publications, null, INTERRUPTED_REASON);
  return publications.length;
};
