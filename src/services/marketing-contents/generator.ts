import logger from '../../config/logger';
import { AppError } from '../../utils/app-error';
import { withBusinessMiddleware } from '../ai-connector/service';
import { findBriefById } from '../marketing-briefs/repository';
import { OWNER_ROLE } from '../users/model';
import { proposeIdea, writeCaption } from './caption';
import {
  errorMessage,
  loadContext,
  type GeneratedContent,
  type GenerationContext,
  type MiddlewareAuth,
} from './context';
import { canvasOf, fitToCanvas } from './canvas';
import { makeCarousel } from './carousel';
import { ensureEvaluation } from './evaluation';
import { makeImage } from './image';
import { findContentById, updateContent } from './repository';
import { saveResult } from './result';
import { siblingImage, siblingTopic } from './siblings';
import { makeVideo } from './video';

/**
 * Membuat satu konten AI (dipanggil worker marketing-content-generation; konten dibuat perencana jadwal tayang
 * atau lewat Buat Konten di menu Konten):
 *   0. hasil postingan sebelumnya dievaluasi (evaluation.ts); tanpa tema/perintah, AI mengusulkan ide konten dulu
 *      (berbeda dari ide brand ini sebelumnya, mengikuti evaluasi dan momen terdekat). Konten jadwal di jam yang sama memakai topik dan gambar
 *      yang sama untuk semua platform (siblings.ts)
 *   1. model chat yang bisa melihat gambar membaca referensi → catatan gaya editing (TANPA warna)
 *      + prompt gambar yang memakai warna brand dari brief
 *   2. gambar dibuat lewat middleware, yang memilih model gambar dan menyimpan hasilnya ke Galeri Gambar
 *      akun middleware bisnis itu. Bila brief punya foto produk/logo, keduanya dikirim sebagai bahan
 *      (/v1/images/edits, diteruskan ke Gemini) supaya produk & logo tampil apa adanya, bukan digambar ulang;
 *      tanpa itu /v1/images/generations dari teks saja
 *      Gambar jadi diperiksa model chat (ejaan, harga, klaim, keaslian produk) dan rasionya; yang bermasalah dibuat
 *      ulang satu kali (image-review.ts)
 *      Video: AI menyusun storyboard sekali (panduan konsistensi tokoh & gaya + adegan sesuai template cerita &
 *      durasi), tiap adegan dibuat Veo lewat /v1/videos/generations (foto produk hanya di adegan produk) dan disimpan
 *      per adegan, lalu klipnya dipotong, disambung, & diberi teks layar menjadi satu video vertikal + pratinjau
 *      Slide: semua slide dirancang sekaligus, lalu gambarnya dibuat & disimpan satu per satu (carousel.ts)
 *   3. caption ditulis terpisah dari brief + kategori (kategori tidak ikut ke gambar)
 *   4. semua tujuan tayangnya akun otomatis: hasilnya langsung "approved" (diposting saat jam tayang);
 *      ada akun manual: "draft", menunggu disetujui pemilik
 * Semua lewat middleware dengan secret key bisnis pemilik konten. Teks user di chat berisi permintaan bisnis
 * yang sebenarnya, supaya middleware menyisipkan skill, context pack, dan catatan memori yang cocok.
 */

const generate = async (auth: MiddlewareAuth, context: GenerationContext): Promise<GeneratedContent> => {
  const { content } = context;
  await ensureEvaluation(auth, context);
  // konten jadwal tanpa tema: ide dibuat dulu dan disimpan, supaya terlihat saat ditinjau
  if (!content.prompt.trim()) {
    content.prompt = (await siblingTopic(content)) ?? (await proposeIdea(auth, context));
    await updateContent(content.id, { prompt: content.prompt, updated_by: 'system' });
  }

  if (content.media_type === 'video') {
    const video = await makeVideo(auth, context);
    // menyambung ulang setelah adegan diubah tidak menulis ulang caption yang sudah ada
    return { ...video, caption: content.caption ?? (await writeCaption(auth, context)) };
  }
  if (content.media_type === 'carousel') {
    const carousel = await makeCarousel(auth, context);
    return { ...carousel, caption: await writeCaption(auth, context) };
  }
  const image = (await siblingImage(content)) ?? (await makeImage(auth, context));
  if (content.media_type === 'story') {
    // Instagram hanya menerima JPEG, dan memotong Story yang rasionya bukan 9:16
    const buffer = await fitToCanvas(image.media.buffer, canvasOf(context.format));
    return { ...image, media: { ...image.media, buffer, mimeType: 'image/jpeg', extension: '.jpg' }, caption: null };
  }
  return { ...image, caption: await writeCaption(auth, context) };
};

export const processContent = async (id: string): Promise<void> => {
  const content = await findContentById(id);
  if (!content) return;

  try {
    const brief = content.brief_id ? await findBriefById(content.brief_id) : null;
    if (!brief) throw new AppError('Brief konten ini sudah dihapus', 400);
    const context = await loadContext(content, brief);

    // Owner pembuat konten boleh dibuatkan akun middleware otomatis; selain itu key bisnis harus sudah ada
    const requester =
      content.user_id === content.owner_id ? { user_id: content.user_id, role: OWNER_ROLE, email: content.created_by } : null;
    const result = await withBusinessMiddleware(content.owner_id, requester, (auth) => generate(auth, context));
    await saveResult(id, result);
  } catch (err) {
    const message = errorMessage(err);
    logger.error(`[content-generation] konten ${id} gagal: ${message}`);
    await updateContent(id, { status: 'failed', error: message, finished_at: new Date(), updated_by: 'system' });
  }
};
