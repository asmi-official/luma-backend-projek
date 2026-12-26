import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/**
 * Alur status konten AI:
 *   queued → generating → draft → approved / rejected
 *                       ↘ failed (bisa dibuat ulang → queued)
 * queued & generating dikerjakan worker marketing-content-generation.
 */
export type MarketingContentStatus = 'queued' | 'generating' | 'draft' | 'approved' | 'rejected' | 'failed';
export const MARKETING_CONTENT_STATUSES: MarketingContentStatus[] = ['queued', 'generating', 'draft', 'approved', 'rejected', 'failed'];

// ref_type gambar hasil AI di tabel files (service documents)
export const MARKETING_CONTENT_FILE_REF_TYPE = 'FILE_MARKETING_CONTENT';

// flex_params yang dirujuk konten
export const CONTENT_FORMAT_TYPE = 'CONTENT_FORMATS';

// image → satu gambar; carousel → beberapa gambar yang digeser (slide); story → satu gambar vertikal yang hilang setelah
// 24 jam; video → klip AI ±8 detik (Veo) yang disambung sampai durasi yang dipilih
export type ContentMediaType = 'image' | 'carousel' | 'story' | 'video';
export const CONTENT_MEDIA_TYPES: ContentMediaType[] = ['image', 'carousel', 'story', 'video'];

// Instagram menerima 2 sampai 10 gambar per postingan slide; buatan AI lebih sedikit supaya kuota gambar tidak cepat habis
export const MAX_SLIDES = 10;
export const AI_SLIDE_COUNTS = [3, 4, 5];
export const MAX_CAPTION_LENGTH = 2200; // batas caption Instagram & TikTok

/** Satu gambar slide. url kosong = belum dibuat AI; prompt kosong = diunggah sendiri */
export interface ContentSlide {
  prompt: string | null;
  file_id: string | null;
  url: string | null;
}
// klip Veo dari aplikasi Gemini berdurasi ±10 detik: adegan direncanakan per 10 detik supaya klip hampir tidak dipotong
export const VIDEO_CLIP_SEC = 10;
// semua video 30-60 detik supaya formatnya sama (alur cerita lengkap); adegan terakhir sisanya:
// 30 = 3 × 10, 45 = 4 × 10 + 5, 60 = 6 × 10. Ucapan tidak pernah dipotong, jadi durasi akhir bisa sedikit lebih panjang
export const VIDEO_DURATIONS = [30, 45, 60];

// drama_dialog → drama singkat bertokoh & berdialog (hook, masalah, produk, reaksi, ajakan beli);
// product_showcase → sinematik produk tanpa tokoh, dengan narasi
export type StoryTemplate = 'drama_dialog' | 'product_showcase';
export const STORY_TEMPLATES: StoryTemplate[] = ['drama_dialog', 'product_showcase'];

/** Tokoh & gaya visual yang ditempel ke setiap prompt adegan supaya tampilan tidak berubah antar-klip */
export interface ConsistencyGuide {
  characters: Record<string, string>; // mis. { KARAKTER: "A young Indonesian woman...", TEMAN: "..." }
  style: string;
  call_to_action: string | null;
}
export const CONTENT_CATEGORY_TYPE = 'CONTENT_CATEGORIES';

export interface MarketingContentAttributes {
  id: string;
  brief_id: string | null; // kosong = gambar diunggah sendiri, tanpa AI
  brief_version: number | null; // versi brief saat konten dibuat
  platform_id: string; // FK ke flex_params (type_param = SOCIAL_PLATFORMS)
  format_id: string; // FK ke flex_params (type_param = CONTENT_FORMATS)
  category_id: string | null; // FK ke flex_params (type_param = CONTENT_CATEGORIES), hanya untuk caption
  prompt: string; // kosong pada konten jadwal tanpa tema: diisi ide dari AI saat dibuat
  brand_colors: string[]; // salinan warna brand saat dibuat: gambar memakai warna ini, bukan warna referensi
  status: MarketingContentStatus;
  media_type: ContentMediaType;
  slide_count: number | null; // hanya slide
  slides: ContentSlide[]; // hanya slide, urut; result_url berisi salinan slide pertama sebagai sampul
  duration_sec: number | null; // hanya video
  story_template: StoryTemplate | null; // hanya video
  consistency_guide: ConsistencyGuide | null; // hanya video, dibuat AI bersama rencana adegan
  with_text_overlay: boolean; // video: teks layar tiap adegan ditempel ke video akhir
  with_music: boolean; // video: backsound instrumental di bawah seluruh video
  music_prompt: string | null; // video: suasana backsound dari storyboard (bahasa Inggris, untuk AI musik)
  music_file_id: string | null; // video: file backsound, disimpan supaya menyambung ulang tidak membuat musik lagi
  music_url: string | null;
  evaluation: string | null; // pelajaran dari hasil postingan sebelumnya, dipakai AI untuk konten ini
  style_notes: string | null; // gaya editing yang dibaca AI dari referensi (tanpa warna)
  image_prompt: string | null;
  image_model: string | null;
  result_file_id: string | null;
  result_url: string | null; // gambar, atau file MP4 untuk video
  thumbnail_file_id: string | null; // video: frame pratinjau
  thumbnail_url: string | null;
  caption: string | null;
  error: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  reviewed_at: Date | null;
  reviewed_by: string | null;
  schedule_id: string | null; // jadwal tayang yang membuat konten ini
  scheduled_at: Date | null; // jam tayang konten ini
  mcp_connection_id: string | null; // AI milik Owner yang membuatnya lewat Luma MCP; null = AI Luma
  mcp_called_at: Date | null; // kapan AI itu dipanggil
  is_manual: boolean; // gambarnya diunggah pengguna, dibuat di AI mana saja di luar Luma
  user_id: string;
  owner_id: string;
  company_id: string | null; // cabang pemilik
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface MarketingContentCreationAttributes
  extends Optional<
    MarketingContentAttributes,
    | 'id'
    | 'brand_colors'
    | 'status'
    | 'media_type'
    | 'slide_count'
    | 'slides'
    | 'duration_sec'
    | 'story_template'
    | 'consistency_guide'
    | 'with_text_overlay'
    | 'with_music'
    | 'music_prompt'
    | 'music_file_id'
    | 'music_url'
    | 'thumbnail_file_id'
    | 'thumbnail_url'
    | 'evaluation'
    | 'style_notes'
    | 'image_prompt'
    | 'image_model'
    | 'result_file_id'
    | 'result_url'
    | 'caption'
    | 'error'
    | 'started_at'
    | 'finished_at'
    | 'reviewed_at'
    | 'reviewed_by'
    | 'schedule_id'
    | 'scheduled_at'
    | 'mcp_connection_id'
    | 'mcp_called_at'
    | 'is_manual'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class MarketingContent
  extends Model<MarketingContentAttributes, MarketingContentCreationAttributes>
  implements MarketingContentAttributes
{
  declare id: string;
  declare brief_id: string | null;
  declare brief_version: number | null;
  declare platform_id: string;
  declare format_id: string;
  declare category_id: string | null;
  declare prompt: string;
  declare brand_colors: string[];
  declare status: MarketingContentStatus;
  declare media_type: ContentMediaType;
  declare slide_count: number | null;
  declare slides: ContentSlide[];
  declare duration_sec: number | null;
  declare story_template: StoryTemplate | null;
  declare consistency_guide: ConsistencyGuide | null;
  declare with_text_overlay: boolean;
  declare with_music: boolean;
  declare music_prompt: string | null;
  declare music_file_id: string | null;
  declare music_url: string | null;
  declare thumbnail_file_id: string | null;
  declare thumbnail_url: string | null;
  declare evaluation: string | null;
  declare style_notes: string | null;
  declare image_prompt: string | null;
  declare image_model: string | null;
  declare result_file_id: string | null;
  declare result_url: string | null;
  declare caption: string | null;
  declare error: string | null;
  declare started_at: Date | null;
  declare finished_at: Date | null;
  declare reviewed_at: Date | null;
  declare reviewed_by: string | null;
  declare schedule_id: string | null;
  declare scheduled_at: Date | null;
  declare mcp_connection_id: string | null;
  declare mcp_called_at: Date | null;
  declare is_manual: boolean;
  declare user_id: string;
  declare owner_id: string;
  declare company_id: string | null;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    // constraints: false → asosiasi hanya untuk include/query, foreign key dikelola lewat migration
    MarketingContent.belongsTo(models['MarketingBrief'], { foreignKey: 'brief_id', targetKey: 'id', as: 'brief', constraints: false });
    MarketingContent.belongsTo(models['FlexParam'], { foreignKey: 'platform_id', targetKey: 'id', as: 'platform', constraints: false });
    MarketingContent.belongsTo(models['FlexParam'], { foreignKey: 'format_id', targetKey: 'id', as: 'format', constraints: false });
    MarketingContent.belongsTo(models['FlexParam'], { foreignKey: 'category_id', targetKey: 'id', as: 'category', constraints: false });
    MarketingContent.hasMany(models['MarketingContentReference'], {
      foreignKey: 'content_id',
      sourceKey: 'id',
      as: 'references',
      constraints: false,
    });
    MarketingContent.belongsTo(models['MarketingSchedule'], { foreignKey: 'schedule_id', targetKey: 'id', as: 'schedule', constraints: false });
    MarketingContent.belongsTo(models['McpConnection'], { foreignKey: 'mcp_connection_id', targetKey: 'id', as: 'maker', constraints: false });
    MarketingContent.hasMany(models['MarketingContentScene'], { foreignKey: 'content_id', sourceKey: 'id', as: 'scenes', constraints: false });
    MarketingContent.hasMany(models['MarketingPublication'], {
      foreignKey: 'content_id',
      sourceKey: 'id',
      as: 'publications',
      constraints: false,
    });
  }
}

MarketingContent.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    brief_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    brief_version: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    platform_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Platform wajib dipilih' },
      },
    },
    format_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Format wajib dipilih' },
      },
    },
    category_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    prompt: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notNull: { msg: 'Perintah wajib diisi' },
      },
    },
    brand_colors: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'queued',
      validate: {
        isIn: { args: [MARKETING_CONTENT_STATUSES], msg: `Status harus salah satu dari: ${MARKETING_CONTENT_STATUSES.join(', ')}` },
      },
    },
    media_type: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'image',
      validate: {
        isIn: { args: [CONTENT_MEDIA_TYPES], msg: `Jenis konten harus salah satu dari: ${CONTENT_MEDIA_TYPES.join(', ')}` },
      },
    },
    slide_count: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    slides: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    duration_sec: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    story_template: {
      type: DataTypes.STRING(30),
      allowNull: true,
      defaultValue: null,
    },
    consistency_guide: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: null,
    },
    with_text_overlay: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    with_music: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    music_prompt: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    music_file_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    music_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    thumbnail_file_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    thumbnail_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    evaluation: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    style_notes: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    image_prompt: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    image_model: {
      type: DataTypes.STRING(100),
      allowNull: true,
      defaultValue: null,
    },
    result_file_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    result_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    caption: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    error: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    started_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    finished_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    reviewed_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    reviewed_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
    schedule_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    scheduled_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    mcp_connection_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    mcp_called_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    is_manual: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'Owner ID wajib diisi' },
      },
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Created by wajib diisi' },
      },
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Updated by wajib diisi' },
      },
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'marketing_contents',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    indexes: [
      { name: 'mkt_content_owner_status_idx', fields: ['owner_id', 'status', 'created_at'] },
      { name: 'mkt_content_company_status_idx', fields: ['company_id', 'status', 'created_at'] },
    ],
  }
);

export default MarketingContent;
