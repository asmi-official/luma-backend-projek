import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type { ContentMediaType, StoryTemplate } from '../marketing-contents/model';

// once → sekali di start_date, daily → setiap hari, weekly → di days_of_week. Jam tayang dalam WIB
export type ScheduleRepeatType = 'once' | 'daily' | 'weekly';
export const SCHEDULE_REPEAT_TYPES: ScheduleRepeatType[] = ['once', 'daily', 'weekly'];

export interface MarketingScheduleAttributes {
  id: string;
  name: string;
  brief_id: string;
  category_id: string; // FK ke flex_params (type_param = CONTENT_CATEGORIES), mengarahkan caption
  category_ids: string[]; // kategori yang bergantian tiap hari tayang (yang pertama = category_id); kosong = selalu category_id
  theme: string | null; // arahan isi konten; kosong = AI menentukan ide sendiri setiap tayang
  media_type: ContentMediaType; // gambar, slide, Story, atau video untuk setiap konten jadwal ini
  slide_count: number | null; // slide: jumlah gambarnya
  duration_sec: number | null; // video: 30, 45, atau 60 detik
  story_template: StoryTemplate | null; // video: drama_dialog atau product_showcase
  with_text_overlay: boolean; // video: teks layar tiap adegan ditempel ke video akhir
  with_music: boolean; // video: backsound instrumental di bawah seluruh video
  prepare_weekly: boolean; // konten Senin sampai Minggu dibuat hari Sabtu sebelumnya, bukan menjelang tayang
  with_story: boolean; // setiap postingan disusul Story bertopik sama di Instagram & Facebook
  facebook_single_image: boolean; // jadwal slide: Facebook memakai satu gambar saja
  mcp_connection_id: string | null; // AI milik Owner yang membuat kontennya lewat Luma MCP; null = AI Luma
  is_manual: boolean; // gambar setiap kontennya diunggah pengguna
  repeat_type: ScheduleRepeatType;
  days_of_week: number[]; // 0 = Minggu ... 6 = Sabtu (hanya weekly)
  publish_times: string[]; // "HH:MM" WIB, urut
  start_date: string; // YYYY-MM-DD
  end_date: string | null; // kosong = tanpa batas (once: tidak dipakai)
  require_approval: boolean; // tidak dipakai lagi (selalu false): persetujuan kini mengikuti cara tayang akun (manual = disetujui dulu)
  is_active: boolean;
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

export interface MarketingScheduleCreationAttributes
  extends Optional<
    MarketingScheduleAttributes,
    'id' | 'theme' | 'media_type' | 'slide_count' | 'duration_sec' | 'story_template' | 'with_text_overlay' | 'with_music' | 'category_ids' | 'prepare_weekly' | 'with_story' | 'facebook_single_image' | 'mcp_connection_id' | 'is_manual' | 'days_of_week' | 'end_date' | 'require_approval' | 'is_active' | 'deleted_at' | 'deleted_by'
  > {}

class MarketingSchedule
  extends Model<MarketingScheduleAttributes, MarketingScheduleCreationAttributes>
  implements MarketingScheduleAttributes
{
  declare id: string;
  declare name: string;
  declare brief_id: string;
  declare category_id: string;
  declare category_ids: string[];
  declare theme: string | null;
  declare media_type: ContentMediaType;
  declare slide_count: number | null;
  declare duration_sec: number | null;
  declare story_template: StoryTemplate | null;
  declare with_text_overlay: boolean;
  declare with_music: boolean;
  declare prepare_weekly: boolean;
  declare with_story: boolean;
  declare facebook_single_image: boolean;
  declare mcp_connection_id: string | null;
  declare is_manual: boolean;
  declare repeat_type: ScheduleRepeatType;
  declare days_of_week: number[];
  declare publish_times: string[];
  declare start_date: string;
  declare end_date: string | null;
  declare require_approval: boolean;
  declare is_active: boolean;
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
    MarketingSchedule.belongsTo(models['MarketingBrief'], { foreignKey: 'brief_id', targetKey: 'id', as: 'brief', constraints: false });
    MarketingSchedule.belongsTo(models['FlexParam'], { foreignKey: 'category_id', targetKey: 'id', as: 'category', constraints: false });
    MarketingSchedule.belongsTo(models['McpConnection'], { foreignKey: 'mcp_connection_id', targetKey: 'id', as: 'maker', constraints: false });
    MarketingSchedule.hasMany(models['MarketingScheduleAccount'], {
      foreignKey: 'schedule_id',
      sourceKey: 'id',
      as: 'accounts',
      constraints: false,
    });
    MarketingSchedule.hasMany(models['MarketingScheduleReference'], {
      foreignKey: 'schedule_id',
      sourceKey: 'id',
      as: 'references',
      constraints: false,
    });
  }
}

MarketingSchedule.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama jadwal wajib diisi' },
        notEmpty: { msg: 'Nama jadwal tidak boleh kosong' },
      },
    },
    brief_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    category_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    category_ids: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    theme: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    media_type: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'image',
    },
    slide_count: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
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
    prepare_weekly: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    with_story: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    facebook_single_image: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    mcp_connection_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    is_manual: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    repeat_type: {
      type: DataTypes.STRING(10),
      allowNull: false,
      validate: {
        isIn: { args: [SCHEDULE_REPEAT_TYPES], msg: `Pengulangan harus salah satu dari: ${SCHEDULE_REPEAT_TYPES.join(', ')}` },
      },
    },
    days_of_week: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    publish_times: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    },
    start_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    end_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      defaultValue: null,
    },
    require_approval: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'marketing_schedules',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default MarketingSchedule;
