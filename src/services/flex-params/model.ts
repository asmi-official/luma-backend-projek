import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// master satuan (kg, gram, liter, ...). global untuk semua usaha dan diisi lewat migration.
// satuan turunan menunjuk satuan dasarnya lewat header_id: 1 satuan ini = conversion x satuan dasar
export const UNIT_TYPE_PARAM = 'UNIT';

// asal transaksi (LUMA, nanti marketplace). global dan diisi lewat migration
export const TRANSACTION_SOURCE_TYPE_PARAM = 'TRANSACTION_SOURCE';

// bank Virtual Account yang didukung Midtrans, beserta logonya. global dan diisi lewat migration
export const VA_BANK_TYPE_PARAM = 'VA_BANK';
// e-wallet yang didukung Midtrans, sama seperti VA_BANK
export const EWALLET_TYPE_PARAM = 'EWALLET';

// jenis usaha tiap cabang (Layanan & Penjualan, Supply Chain, Keduanya). global dan diisi lewat migration
export const BUSINESS_TYPE_PARAM = 'BUSINESS_TYPE';

export interface FlexParamAttributes {
  id: string;
  type_param: string;
  value_param: string;
  description?: string | null;
  user_id: string;
  owner_id?: string | null;
  company_id?: string | null;   // khusus CATEGORY_OWNER: cabang pemiliknya
  source_param_id?: string | null; // khusus CATEGORY_OWNER hasil salin: kategori paling awal
  photo_id?: string | null;
  photo_url?: string | null;
  header_id?: string | null;
  level: number;
  conversion?: string | null;   // khusus UNIT (DECIMAL → string)
  icon?: string | null;
  color_icon?: string | null;
  color_bg_icon?: string | null;
  active: boolean;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface FlexParamCreationAttributes
  extends Optional<FlexParamAttributes, 'id' | 'description' | 'owner_id' | 'company_id' | 'source_param_id' | 'photo_id' | 'photo_url' | 'header_id' | 'level' | 'conversion' | 'icon' | 'color_icon' | 'color_bg_icon' | 'deleted_at' | 'deleted_by' | 'active'> {}

class FlexParam extends Model<FlexParamAttributes, FlexParamCreationAttributes> implements FlexParamAttributes {
  declare id: string;
  declare type_param: string;
  declare value_param: string;
  declare description: string | null;
  declare user_id: string;
  declare owner_id: string | null;
  declare company_id: string | null;
  declare source_param_id: string | null;
  declare photo_id: string | null;
  declare photo_url: string | null;
  declare header_id: string | null;
  declare level: number;
  declare conversion: string | null;
  declare icon: string | null;
  declare color_icon: string | null;
  declare color_bg_icon: string | null;
  declare active: boolean;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

FlexParam.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    type_param: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Type param wajib diisi' },
        notEmpty: { msg: 'Type param tidak boleh kosong' },
      },
    },
    value_param: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Value param wajib diisi' },
        notEmpty: { msg: 'Value param tidak boleh kosong' },
      },
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
        isUUID: { args: 4, msg: 'User ID harus berupa UUID valid' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    source_param_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    photo_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    photo_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    header_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    level: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },
    conversion: {
      type: DataTypes.DECIMAL(18, 8),
      allowNull: true,
      defaultValue: null,
    },
    icon: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    color_icon: {
      type: DataTypes.STRING(50),
      allowNull: true,
      defaultValue: null,
    },
    color_bg_icon: {
      type: DataTypes.STRING(50),
      allowNull: true,
      defaultValue: null,
    },
    active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Created by wajib diisi' },
        notEmpty: { msg: 'Created by tidak boleh kosong' },
      },
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Updated by wajib diisi' },
        notEmpty: { msg: 'Updated by tidak boleh kosong' },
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
    tableName: 'flex_params',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default FlexParam;
