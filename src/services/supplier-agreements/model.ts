import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type Company from '../company/model';
import type { AgreementEntry } from '../trade-promos/model';

/** price = harga barang untuk semua PO, cost = biaya yang ditanggung supplier, misalnya ongkir */
export const AGREEMENT_KINDS = ['price', 'cost'] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];

// draft     → belum dikirim
// proposed  → menunggu persetujuan supplier
// revising  → supplier minta diubah
// active    → resmi dan terkunci
// stopped   → dihentikan sebelum waktunya; PO dan pengeluaran sebelum itu tetap memakainya
// cancelled → tidak jadi, belum pernah resmi
export type AgreementStatus = 'draft' | 'proposed' | 'revising' | 'active' | 'stopped' | 'cancelled';

/** price per satuan stok, sama dengan purchase_order_items, supaya bisa dibandingkan walau isi kartonnya berbeda */
export type AgreedPrice = { name: string; unit_id: string; unit: string; pack_unit: string | null; pack_size: number | null; price: number };

export interface SupplierAgreementAttributes {
  id: string;
  agreement_no: string;
  kind: AgreementKind;
  name: string;
  status: AgreementStatus;
  // disalin dari data supplier saat dibuat
  supplier_id: string;
  supplier_name: string;
  supplier_contact: string;
  supplier_phone: string;
  /** Hanya untuk kind = price */
  prices: AgreedPrice[] | null;
  /** Hanya untuk kind = cost: paling banyak per PO. Kosong = ditanggung semua */
  max_amount: string | number | null;
  starts_on: string;
  ends_on: string;
  /** Daftar harga atau chat yang menjadi dasarnya, boleh kosong */
  proof_url: string | null;
  history: AgreementEntry[];
  approved_at: Date | null;
  approved_by: string | null;
  stopped_at: Date | null;
  stopped_by: string | null;
  stop_reason: string | null;
  document_sent_at: Date | null;
  check_code: string;
  company_id: string;
  owner_id: string;
  created_by: string;
  updated_by: string;
}

type Generated = 'approved_at' | 'approved_by' | 'stopped_at' | 'stopped_by' | 'stop_reason' | 'document_sent_at' | 'check_code' | 'history';
export type SupplierAgreementCreationAttributes = Optional<SupplierAgreementAttributes, Generated>;

class SupplierAgreement extends Model<SupplierAgreementAttributes, SupplierAgreementCreationAttributes> implements SupplierAgreementAttributes {
  declare id: string;
  declare agreement_no: string;
  declare kind: AgreementKind;
  declare name: string;
  declare status: AgreementStatus;
  declare supplier_id: string;
  declare supplier_name: string;
  declare supplier_contact: string;
  declare supplier_phone: string;
  declare prices: AgreedPrice[] | null;
  declare max_amount: number | null;
  declare starts_on: string;
  declare ends_on: string;
  declare proof_url: string | null;
  declare history: AgreementEntry[];
  declare approved_at: Date | null;
  declare approved_by: string | null;
  declare stopped_at: Date | null;
  declare stopped_by: string | null;
  declare stop_reason: string | null;
  declare document_sent_at: Date | null;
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
    SupplierAgreement.belongsTo(models['Company'], { foreignKey: 'company_id', as: 'company', constraints: false });
  }
}

SupplierAgreement.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    agreement_no: { type: DataTypes.STRING(100), allowNull: false },
    kind: { type: DataTypes.STRING(10), allowNull: false },
    name: { type: DataTypes.STRING(100), allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false },
    supplier_id: { type: DataTypes.UUID, allowNull: false },
    supplier_name: { type: DataTypes.STRING(255), allowNull: false },
    supplier_contact: { type: DataTypes.STRING(255), allowNull: false },
    supplier_phone: { type: DataTypes.STRING(30), allowNull: false },
    prices: { type: DataTypes.JSONB, allowNull: true },
    max_amount: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: true,
      get(this: SupplierAgreement) {
        const value = this.getDataValue('max_amount');
        return value === null || value === undefined ? value : Number(value);
      },
    },
    starts_on: { type: DataTypes.DATEONLY, allowNull: false },
    ends_on: { type: DataTypes.DATEONLY, allowNull: false },
    proof_url: { type: DataTypes.TEXT, allowNull: true },
    history: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    approved_at: { type: DataTypes.DATE, allowNull: true },
    approved_by: { type: DataTypes.STRING(100), allowNull: true },
    stopped_at: { type: DataTypes.DATE, allowNull: true },
    stopped_by: { type: DataTypes.STRING(100), allowNull: true },
    stop_reason: { type: DataTypes.STRING(200), allowNull: true },
    document_sent_at: { type: DataTypes.DATE, allowNull: true },
    check_code: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    company_id: { type: DataTypes.UUID, allowNull: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
    created_by: { type: DataTypes.STRING, allowNull: false },
    updated_by: { type: DataTypes.STRING, allowNull: false },
  },
  { sequelize, tableName: 'supplier_agreements', underscored: true, createdAt: 'created_at', updatedAt: 'updated_at' }
);

export default SupplierAgreement;
