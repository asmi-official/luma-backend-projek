import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// pending → belum dibuat, generating → sedang dibuat Veo, done → klip jadi, failed → gagal (bisa dibuat ulang)
export type ContentSceneStatus = 'pending' | 'generating' | 'done' | 'failed';
export const CONTENT_SCENE_STATUSES: ContentSceneStatus[] = ['pending', 'generating', 'done', 'failed'];

// tingkat backsound di adegan: full (pembuka, close-up produk, ajakan beli), soft (ada ucapan), none (hening, momen dramatis)
export type SceneMusicLevel = 'full' | 'soft' | 'none';
export const SCENE_MUSIC_LEVELS: SceneMusicLevel[] = ['full', 'soft', 'none'];

// ref_type file klip adegan di tabel files (service documents)
export const CONTENT_SCENE_FILE_REF_TYPE = 'FILE_MARKETING_CONTENT_SCENE';

/**
 * Satu adegan (klip) konten video. Klip hanya bahan: setelah semua adegan selesai, klipnya disambung (dipotong sesuai
 * durasi, diberi teks layar) menjadi video akhir di marketing_contents.result_url, yang itulah yang diposting.
 */
export interface MarketingContentSceneAttributes {
  id: string;
  content_id: string;
  position: number; // urutan adegan, mulai 1
  title: string; // peran di cerita, mis. "Hook", "Masalah", "Ajakan beli"
  duration_sec: number; // durasi di video akhir (klip Veo dipotong ke durasi ini)
  visual: string | null; // gambaran adegan untuk ditinjau orang
  dialog: string | null; // ucapan bahasa Indonesia (tertulis dalam tanda kutip di prompt)
  speaker: string | null; // KARAKTER, TEMAN, REKAN, NARATOR, ...
  on_screen_text: string | null; // teks layar yang ditempel backend, bukan digambar AI
  prompt: string; // prompt Veo lengkap: panduan konsistensi + adegan + aturan
  uses_product: boolean; // foto produk dari brief dilampirkan ke Veo
  music_level: SceneMusicLevel;
  status: ContentSceneStatus;
  attempts: number;
  clip_file_id: string | null;
  clip_url: string | null;
  model: string | null;
  error: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
}

export interface MarketingContentSceneCreationAttributes
  extends Optional<
    MarketingContentSceneAttributes,
    | 'id'
    | 'visual'
    | 'dialog'
    | 'speaker'
    | 'on_screen_text'
    | 'uses_product'
    | 'music_level'
    | 'status'
    | 'attempts'
    | 'clip_file_id'
    | 'clip_url'
    | 'model'
    | 'error'
    | 'started_at'
    | 'finished_at'
  > {}

class MarketingContentScene
  extends Model<MarketingContentSceneAttributes, MarketingContentSceneCreationAttributes>
  implements MarketingContentSceneAttributes
{
  declare id: string;
  declare content_id: string;
  declare position: number;
  declare title: string;
  declare duration_sec: number;
  declare visual: string | null;
  declare dialog: string | null;
  declare speaker: string | null;
  declare on_screen_text: string | null;
  declare prompt: string;
  declare uses_product: boolean;
  declare music_level: SceneMusicLevel;
  declare status: ContentSceneStatus;
  declare attempts: number;
  declare clip_file_id: string | null;
  declare clip_url: string | null;
  declare model: string | null;
  declare error: string | null;
  declare started_at: Date | null;
  declare finished_at: Date | null;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;

  static associate(models: Record<string, any>): void {
    MarketingContentScene.belongsTo(models['MarketingContent'], { foreignKey: 'content_id', targetKey: 'id', as: 'content', constraints: false });
  }
}

MarketingContentScene.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    content_id: { type: DataTypes.UUID, allowNull: false },
    position: { type: DataTypes.INTEGER, allowNull: false },
    title: { type: DataTypes.STRING(100), allowNull: false },
    duration_sec: { type: DataTypes.INTEGER, allowNull: false },
    visual: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    dialog: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    speaker: { type: DataTypes.STRING(50), allowNull: true, defaultValue: null },
    on_screen_text: { type: DataTypes.STRING(150), allowNull: true, defaultValue: null },
    prompt: { type: DataTypes.TEXT, allowNull: false },
    uses_product: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    music_level: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'soft',
      validate: { isIn: { args: [SCENE_MUSIC_LEVELS], msg: `Tingkat backsound harus salah satu dari: ${SCENE_MUSIC_LEVELS.join(', ')}` } },
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'pending',
      validate: { isIn: { args: [CONTENT_SCENE_STATUSES], msg: `Status adegan harus salah satu dari: ${CONTENT_SCENE_STATUSES.join(', ')}` } },
    },
    attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    clip_file_id: { type: DataTypes.UUID, allowNull: true, defaultValue: null },
    clip_url: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    model: { type: DataTypes.STRING(100), allowNull: true, defaultValue: null },
    error: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
    started_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    finished_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    created_by: { type: DataTypes.STRING(255), allowNull: false },
    updated_by: { type: DataTypes.STRING(255), allowNull: false },
  },
  {
    sequelize,
    tableName: 'marketing_content_scenes',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

export default MarketingContentScene;
