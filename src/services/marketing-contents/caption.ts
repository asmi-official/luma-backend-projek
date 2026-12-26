import { col, fn, Op } from 'sequelize';
import { chatCompletion } from '../../clients/middleware-ai';
import { AppError } from '../../utils/app-error';
import { briefSummary, evaluationNote, requestSummary, type GenerationContext, type MiddlewareAuth } from './context';
import MarketingContent from './model';
import { upcomingMoments } from './moments';

// ide konten yang sudah pernah dipakai brand ini, supaya ide baru tidak berulang
const RECENT_IDEAS = 10;

const formatScheduleDate = (at: Date): string =>
  new Intl.DateTimeFormat('id-ID', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(at);

export const recentIdeas = async (brief_id: string, exceptId: string): Promise<string[]> => {
  const rows = await MarketingContent.findAll({
    where: { brief_id, id: { [Op.ne]: exceptId }, prompt: { [Op.ne]: '' } },
    attributes: ['prompt'],
    // satu ide dipakai beberapa konten (platform lain dan Story-nya), jadi dihitung sekali
    group: ['prompt'],
    order: [[fn('max', col('created_at')), 'DESC']],
    limit: RECENT_IDEAS,
  });
  return rows.map((row) => row.prompt);
};

/** Ide konten untuk jadwal tanpa tema: AI memilih sendiri dari brief, kategori, tanggal tayang & ide sebelumnya */
export const proposeIdea = async (auth: MiddlewareAuth, context: GenerationContext): Promise<string> => {
  const { content, brief, platform, category, product } = context;
  const recent = await recentIdeas(brief.id, content.id);
  const moments = upcomingMoments(content.scheduled_at ?? new Date());
  const system = [
    `Kamu perencana konten media sosial. Usulkan SATU ide konten ${platform} untuk brand berikut dalam bahasa Indonesia, 1-2 kalimat: apa yang ditampilkan di gambar dan pesan utamanya.`,
    briefSummary(brief),
    brief.target_audience && `Target pembeli: ${brief.target_audience}.`,
    brief.notes && `Catatan brand: ${brief.notes}`,
    product.names.length > 0 &&
      `Foto produk yang tersedia: ${product.names.join(', ')}. Ide harus menampilkan salah satu produk ini sebagai menu atau barang utamanya, karena hanya produk ini yang punya foto asli.`,
    category && `Kategori konten: ${category.value_param}.${category.description ? ` Arahan: ${category.description}` : ''}`,
    content.scheduled_at && `Jadwal tayang: ${formatScheduleDate(content.scheduled_at)} WIB.`,
    moments.length > 0 &&
      `Momen di Indonesia sekitar tanggal itu: ${moments.join(', ')}. Utamakan ide yang terkait momen terdekat bila cocok dengan brand dan belum dipakai di ide sebelumnya; jangan dipaksakan. Hormati momen keagamaan, dan jangan menulis tanggal pastinya.`,
    evaluationNote(context),
    recent.length > 0 && `Ide yang sudah pernah dipakai (jangan diulang, cari sudut lain):\n${recent.map((idea) => `- ${idea}`).join('\n')}`,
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

export const writeCaption = async (auth: MiddlewareAuth, context: GenerationContext): Promise<string> => {
  const { content, brief, platform, category } = context;
  const system = [
    `Kamu copywriter media sosial. Tulis SATU caption ${platform} dalam bahasa Indonesia untuk brand berikut.`,
    briefSummary(brief),
    // gaya bahasa caption ditentukan kategori konten
    category && `Kategori konten: ${category.value_param}.${category.description ? ` Arahan gaya bahasa: ${category.description}` : ''}`,
    brief.target_audience && `Target pembeli: ${brief.target_audience}.`,
    brief.notes && `Catatan brand (wajib diikuti untuk caption, termasuk klaim yang boleh, kata terlarang, dan yang wajib disebut): ${brief.notes}`,
    `Permintaan bisnis: ${content.prompt}`,
    evaluationNote(context),
    'Jangan mengarang harga, diskon, tanggal, atau klaim yang tidak disebut di brief atau permintaan.',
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
        content: `Tulis caption ${requestSummary(context)}${category ? ` (kategori ${category.value_param})` : ''}`,
      },
    ],
    { conversationId: `marketing-content-${content.id}`, tools: false }
  );
  return caption.replace(/^["“]|["”]$/g, '').trim().slice(0, 2200);
};
