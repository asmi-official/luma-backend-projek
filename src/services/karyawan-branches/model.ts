import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// penghubung karyawan dan cabang (many to many): cabang mana saja yang boleh dikelola karyawan.
// tempat kerjanya (karyawans.branch_id) selalu ikut di sini
export interface KaryawanBranchAttributes {
  id: string;
  karyawan_id: string;
  company_id: string;
  /** User yang memberi izin, bukan akun karyawannya */
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface KaryawanBranchCreationAttributes
  extends Optional<KaryawanBranchAttributes, 'id' | 'deleted_at' | 'deleted_by'> {}

class KaryawanBranch
  extends Model<KaryawanBranchAttributes, KaryawanBranchCreationAttributes>
  implements KaryawanBranchAttributes
{
  declare id: string;
  declare karyawan_id: string;
  declare company_id: string;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    KaryawanBranch.belongsTo(models['Company'], {
      foreignKey: 'company_id',
      targetKey: 'id',
      as: 'company',
      constraints: false,
    });
  }
}

KaryawanBranch.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    karyawan_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    company_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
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
    tableName: 'karyawan_branches',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default KaryawanBranch;
