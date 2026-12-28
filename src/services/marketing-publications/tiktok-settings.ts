import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { getTikTokCreator, TIKTOK_PRIVACY_LEVELS, type TikTokPostOptions, type TikTokPrivacy } from '../../clients/tiktok';
import { ConflictError, ForbiddenError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { getUsableAccessTokenService } from '../marketing-social-accounts/service';
import { MAX_CAPTION_LENGTH } from '../marketing-contents/model';
import { postsAutomatically, type ChannelAccount } from './channels';
import type MarketingPublication from './model';
import { findPublicationById, updatePublication } from './repository';
import { getOwnedPublication, retryPublicationService } from './service';

/**
 * Pengaturan posting TikTok, dipilih pengguna untuk setiap tayang karena TikTok mewajibkannya:
 * https://developers.tiktok.com/docs/en/content-sharing-guidelines
 */

/** media_url: file yang dilihat pengguna saat menyetujui, supaya konten yang dibuat ulang harus disetujui lagi */
export type TikTokSettings = TikTokPostOptions & { media_url: string };

export const TIKTOK_SETTINGS_REASON = 'Atur dulu posting TikTok ini di Jadwal Tayang, lalu kirim';

const EDITABLE_STATUSES = ['pending', 'failed', 'skipped'];

const isTikTok = (account: ChannelAccount | null): boolean =>
  account !== null && postsAutomatically(account) && account.platform?.value_param.trim().toLowerCase() === 'tiktok';

/** Pengaturan yang masih berlaku untuk file konten sekarang; null = pengguna belum menyetujuinya */
export const approvedTikTokSettings = (publication: MarketingPublication, mediaUrl: string | null): TikTokSettings | null => {
  const settings = publication.tiktok_settings;
  return settings && settings.media_url === mediaUrl ? settings : null;
};

const parseOptions = (input: Record<string, unknown>): TikTokPostOptions => {
  const title = typeof input['title'] === 'string' ? input['title'].trim() : '';
  if (title.length > MAX_CAPTION_LENGTH) throw invalid('title', `Maksimal ${MAX_CAPTION_LENGTH} karakter`);
  const privacy_level = input['privacy_level'] as TikTokPrivacy;
  if (!TIKTOK_PRIVACY_LEVELS.includes(privacy_level)) throw invalid('privacy_level', 'Pilih siapa yang bisa melihat postingan ini');

  const options: TikTokPostOptions = {
    title,
    privacy_level,
    allow_comment: input['allow_comment'] === true,
    allow_duet: input['allow_duet'] === true,
    allow_stitch: input['allow_stitch'] === true,
    own_brand: input['own_brand'] === true,
    branded_content: input['branded_content'] === true,
    ai_generated: input['ai_generated'] === true,
  };
  if (options.branded_content && privacy_level === 'SELF_ONLY') {
    throw invalid('privacy_level', 'Konten kerja sama berbayar tidak bisa diposting sebagai privat');
  }
  return options;
};

const getTikTokPublication = async (id: string, requester: JwtPayload, t: Transaction) => {
  const publication = await getOwnedPublication(id, requester, t);
  if (!isTikTok(publication.get('account') as ChannelAccount | null)) {
    throw invalid('id', 'Pengaturan ini hanya untuk akun TikTok yang diposting otomatis');
  }
  return publication;
};

/** Info kreator terbaru untuk form posting. TikTok dipanggil setelah transaksi selesai */
export const getTikTokCreatorService = async (id: string, requester: JwtPayload) => {
  const accessToken = await sequelize.transaction(async (t) => {
    const publication = await getTikTokPublication(id, requester, t);
    return getUsableAccessTokenService(publication.social_account_id, t);
  });
  return getTikTokCreator(accessToken);
};

/** Menyimpan pilihan pengguna. Tayang yang sudah dilewati atau gagal langsung dijadwalkan lagi */
export const saveTikTokSettingsService = async (id: string, input: Record<string, unknown>, requester: JwtPayload, t: Transaction) => {
  // persetujuan harus datang dari orang yang melihat pratinjaunya, bukan dari aplikasi atau AI lewat API key
  if (requester.api_access) throw new ForbiddenError('Pengaturan TikTok hanya bisa disetujui langsung di Luma');

  const publication = await getTikTokPublication(id, requester, t);
  if (!EDITABLE_STATUSES.includes(publication.status)) {
    throw new ConflictError('Tayang ini tidak bisa diatur', [{ field: 'status', message: 'Hanya tayang yang belum terposting yang bisa diatur' }]);
  }
  const media_url = (publication.get('content') as { result_url: string | null } | null)?.result_url;
  if (!media_url) throw invalid('content_id', 'Kontennya belum jadi. Tunggu sampai selesai, lalu atur lagi');

  await updatePublication(id, { tiktok_settings: { ...parseOptions(input), media_url }, updated_by: requester.email }, t);
  if (publication.status !== 'pending') return retryPublicationService(id, requester, t);
  return findPublicationById(id, t);
};
