import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type Product from '../products/model';
import type MaterialUse from '../material-uses/model';

// running   → bahannya sudah dipotong, produknya sedang dibuat
// done      → hasil yang jadi sudah masuk stok produk
// cancelled → tidak jadi dibuat, bahannya kembali ke Inventory
export const PRODUCTION_STATUSES = ['running', 'done', 'cancelled'] as const;
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number];

export interface ProductionAttributes {
  id: string;
  production_no: string;
  status: ProductionStatus;
  product_id: string;
  // disalin saat mulai, jadi tidak ikut berubah saat produknya diedit
  product_name: string;
  unit: string;
  quantity: number;
  result_quantity: number | null;
  failure_note: string | null;
  worker_name: string;
  // nama saat itu, supaya dokumennya tetap terbaca walau akunnya berubah atau dihapus
  started_by: string;
  finished_at: Date | null;
  finished_by: string | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

export type ProductionCreationAttributes = Optional<
  ProductionAttributes,
  'status' | 'result_quantity' | 'failure_note' | 'finished_at' | 'finished_by' | 'cancelled_at' | 'cancelled_by' | 'cancel_reason'
>;

class Production extends Model<ProductionAttributes, ProductionCreationAttributes> implements ProductionAttributes {
  declare id: string;
  declare production_no: string;
  declare status: ProductionStatus;
  declare product_id: string;
  declare product_name: string;
  declare unit: string;
  declare quantity: number;
  declare result_quantity: number | null;
  declare failure_note: string | null;
  declare worker_name: string;
  declare started_by: string;
  declare finished_at: Date | null;
  declare finished_by: string | null;
  declare cancelled_at: Date | null;
  declare cancelled_by: string | null;
  declare cancel_reason: string | null;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare materials: MaterialUse[];
  declare product: Pick<Product, 'id' | 'stock'>;
  declare company: { id: string; company_name: string } | null;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    Production.hasMany(models['MaterialUse'], { foreignKey: 'production_id', as: 'materials', constraints: false });
    Production.belongsTo(models['Product'], { foreignKey: 'product_id', as: 'product', constraints: false });
    Production.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

Production.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    production_no: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'running' },
    product_id: { type: DataTypes.UUID, allowNull: false },
    product_name: { type: DataTypes.STRING, allowNull: false },
    unit: { type: DataTypes.STRING(100), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    result_quantity: { type: DataTypes.INTEGER, allowNull: true },
    failure_note: { type: DataTypes.STRING(200), allowNull: true },
    worker_name: { type: DataTypes.STRING(100), allowNull: false },
    started_by: { type: DataTypes.STRING, allowNull: false },
    finished_at: { type: DataTypes.DATE, allowNull: true },
    finished_by: { type: DataTypes.STRING, allowNull: true },
    cancelled_at: { type: DataTypes.DATE, allowNull: true },
    cancelled_by: { type: DataTypes.STRING, allowNull: true },
    cancel_reason: { type: DataTypes.STRING(200), allowNull: true },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'productions', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default Production;
