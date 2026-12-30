import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrder from '../sales-orders/model';
import type TradePromo from '../trade-promos/model';

/**
 * Satu SO yang memakai promo. given = yang diterima customer; covered = bagian yang ditanggung promo, selebihnya ditanggung usaha
 * sendiri karena limitnya habis. SO yang batal mengembalikan limitnya tanpa menghapus barisnya.
 */
export interface TradePromoUsageAttributes {
  id: string;
  trade_promo_id: string;
  sales_order_id: string;
  /** Jumlah barang yang ikut promo di SO itu, tanpa yang gratis */
  bought_quantity: number;
  given_amount: string | number;
  covered_amount: string | number;
  given_quantity: number;
  covered_quantity: number;
  // terisi selama masuk debit note yang tidak batal
  debit_note_id: string | null;
  claimed_amount: string | number | null;
  claimed_quantity: number | null;
  /** Jatahnya ditahan sampai jam ini selama SO-nya belum dibayar; kosong = tidak dibatasi */
  held_until: Date | null;
  owner_id: string;
}

export type TradePromoUsageCreationAttributes = Optional<TradePromoUsageAttributes, 'id' | 'debit_note_id' | 'claimed_amount' | 'claimed_quantity' | 'held_until'>;

class TradePromoUsage extends Model<TradePromoUsageAttributes, TradePromoUsageCreationAttributes> implements TradePromoUsageAttributes {
  declare id: string;
  declare trade_promo_id: string;
  declare sales_order_id: string;
  declare bought_quantity: number;
  declare given_amount: number;
  declare covered_amount: number;
  declare given_quantity: number;
  declare covered_quantity: number;
  declare debit_note_id: string | null;
  declare claimed_amount: number | null;
  declare claimed_quantity: number | null;
  declare held_until: Date | null;
  declare owner_id: string;
  declare created_at: Date;
  declare promo: TradePromo;
  declare sales_order: SalesOrder;

  static associate(models: Record<string, any>): void {
    TradePromoUsage.belongsTo(models['TradePromo'], { foreignKey: 'trade_promo_id', as: 'promo', constraints: false });
    TradePromoUsage.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
  }
}

const money = (name: 'given_amount' | 'covered_amount' | 'claimed_amount', allowNull = false) => ({
  type: DataTypes.DECIMAL(18, 2),
  allowNull,
  get(this: TradePromoUsage) {
    const value = this.getDataValue(name);
    return value === null || value === undefined ? value : Number(value);
  },
});

TradePromoUsage.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    trade_promo_id: { type: DataTypes.UUID, allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    bought_quantity: { type: DataTypes.INTEGER, allowNull: false },
    given_amount: { ...money('given_amount'), defaultValue: 0 },
    covered_amount: { ...money('covered_amount'), defaultValue: 0 },
    given_quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    covered_quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    debit_note_id: { type: DataTypes.UUID, allowNull: true },
    claimed_amount: money('claimed_amount', true),
    claimed_quantity: { type: DataTypes.INTEGER, allowNull: true },
    held_until: { type: DataTypes.DATE, allowNull: true },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'trade_promo_usages', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default TradePromoUsage;
