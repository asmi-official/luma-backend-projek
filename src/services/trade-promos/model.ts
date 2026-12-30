import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type Company from '../company/model';

// draft         → belum diterbitkan
// waiting_owner → promo yang ditanggung sendiri, dibuat karyawan, menunggu izin Owner
// proposed      → sudah dikirim, menunggu persetujuan supplier
// revising      → supplier minta diubah
// active        → resmi dan terkunci, bisa dipakai di Sales Order selama masa berlakunya
// stopped       → dihentikan sebelum waktunya; yang sudah terpakai tetap bisa diklaim
// cancelled     → tidak jadi, belum pernah resmi
export const TRADE_PROMO_STATUSES = ['draft', 'waiting_owner', 'proposed', 'revising', 'active', 'stopped', 'cancelled'] as const;
export type TradePromoStatus = (typeof TRADE_PROMO_STATUSES)[number];
export type PromoFunder = 'supplier' | 'self';
/** percent dan amount memotong harga, goods memberi barang gratis */
export type PromoForm = 'percent' | 'amount' | 'goods';
export type PromoProduct = { id: string; name: string; unit: string };
export type PromoCustomer = { name: string; phone: string };
export type AgreementEntry = { type: 'proposed' | 'change_requested'; at: string; by: string; text: string };

export interface TradePromoAttributes {
  id: string;
  promo_no: string;
  name: string;
  status: TradePromoStatus;
  funded_by: PromoFunder;
  // disalin dari data supplier saat dibuat; kosong untuk yang ditanggung sendiri
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_contact: string | null;
  supplier_phone: string | null;
  form: PromoForm;
  /** Persen, rupiah per satuan, atau (goods) rupiah pengganti per barang gratis kalau supplier menggantinya dengan uang */
  value: string | number;
  products: PromoProduct[];
  min_quantity: number;
  // hanya untuk goods: setiap beli buy_quantity gratis free_quantity
  buy_quantity: number | null;
  free_quantity: number | null;
  free_product: PromoProduct | null;
  /** Rupiah, atau jumlah barang gratis untuk goods. Kosong = tanpa batas */
  budget: string | number | null;
  /** Satuannya sama dengan budget. Kosong = tidak dibatasi per customer */
  max_per_customer: string | number | null;
  starts_on: string;
  ends_on: string;
  claim_until: string | null;
  /** Kosong = semua customer */
  customers: PromoCustomer[] | null;
  history: AgreementEntry[];
  approved_at: Date | null;
  approved_by: string | null;
  stopped_at: Date | null;
  stopped_by: string | null;
  stop_reason: string | null;
  document_sent_at: Date | null;
  last_reported_on: string | null;
  last_reminded_on: string | null;
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

type Generated =
  | 'approved_at' | 'approved_by' | 'stopped_at' | 'stopped_by' | 'stop_reason' | 'document_sent_at' | 'last_reported_on' | 'last_reminded_on' | 'check_code' | 'history';
export type TradePromoCreationAttributes = Optional<TradePromoAttributes, Generated>;

class TradePromo extends Model<TradePromoAttributes, TradePromoCreationAttributes> implements TradePromoAttributes {
  declare id: string;
  declare promo_no: string;
  declare name: string;
  declare status: TradePromoStatus;
  declare funded_by: PromoFunder;
  declare supplier_id: string | null;
  declare supplier_name: string | null;
  declare supplier_contact: string | null;
  declare supplier_phone: string | null;
  declare form: PromoForm;
  declare value: number;
  declare products: PromoProduct[];
  declare min_quantity: number;
  declare buy_quantity: number | null;
  declare free_quantity: number | null;
  declare free_product: PromoProduct | null;
  declare budget: number | null;
  declare max_per_customer: number | null;
  declare starts_on: string;
  declare ends_on: string;
  declare claim_until: string | null;
  declare customers: PromoCustomer[] | null;
  declare history: AgreementEntry[];
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare stopped_at: Date | null;
  declare stopped_by: string | null;
  declare stop_reason: string | null;
  declare document_sent_at: Date | null;
  declare last_reported_on: string | null;
  declare last_reminded_on: string | null;
  declare check_code: string;
  declare company_id: string;
  declare owner_id: string;
  declare created_by: string;
  declare updated_by: string;
  declare created_at: Date;
  declare updated_at: Date;
  declare company: Company;

  static associate(models: Record<string, any>): void {
    // foreign key-nya dibuat lewat migration
    TradePromo.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

const money = (name: 'value' | 'budget' | 'max_per_customer', allowNull: boolean) => ({
  type: DataTypes.DECIMAL(18, 2),
  allowNull,
  get(this: TradePromo) {
    const value = this.getDataValue(name);
    return value === null || value === undefined ? value : Number(value);
  },
});

TradePromo.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    promo_no: { type: DataTypes.STRING(100), allowNull: false },
    name: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    funded_by: { type: DataTypes.STRING(10), allowNull: false },
    supplier_id: { type: DataTypes.UUID, allowNull: true },
    supplier_name: { type: DataTypes.STRING(255), allowNull: true },
    supplier_contact: { type: DataTypes.STRING(255), allowNull: true },
    supplier_phone: { type: DataTypes.STRING(30), allowNull: true },
    form: { type: DataTypes.STRING(10), allowNull: false },
    value: { ...money('value', false), type: DataTypes.DECIMAL(14, 2) },
    products: { type: DataTypes.JSONB, allowNull: false },
    min_quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    buy_quantity: { type: DataTypes.INTEGER, allowNull: true },
    free_quantity: { type: DataTypes.INTEGER, allowNull: true },
    free_product: { type: DataTypes.JSONB, allowNull: true },
    budget: money('budget', true),
    max_per_customer: money('max_per_customer', true),
    starts_on: { type: DataTypes.DATEONLY, allowNull: false },
    ends_on: { type: DataTypes.DATEONLY, allowNull: false },
    claim_until: { type: DataTypes.DATEONLY, allowNull: true },
    customers: { type: DataTypes.JSONB, allowNull: true },
    history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    stopped_at: { type: DataTypes.DATE, allowNull: true },
    stopped_by: { type: DataTypes.STRING(100), allowNull: true },
    stop_reason: { type: DataTypes.STRING(200), allowNull: true },
    document_sent_at: { type: DataTypes.DATE, allowNull: true },
    last_reported_on: { type: DataTypes.DATEONLY, allowNull: true },
    last_reminded_on: { type: DataTypes.DATEONLY, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'trade_promos', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default TradePromo;
