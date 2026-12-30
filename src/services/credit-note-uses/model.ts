import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import type SalesOrder from '../sales-orders/model';

/** Saldo credit note yang memotong SO lain. SO yang ditolak atau batal mengembalikannya tanpa menghapus barisnya */
export interface CreditNoteUseAttributes {
  id: string;
  credit_note_id: string;
  sales_order_id: string;
  amount: string | number;
  owner_id: string;
}

export type CreditNoteUseCreationAttributes = Optional<CreditNoteUseAttributes, 'id'>;

class CreditNoteUse extends Model<CreditNoteUseAttributes, CreditNoteUseCreationAttributes> implements CreditNoteUseAttributes {
  declare id: string;
  declare credit_note_id: string;
  declare sales_order_id: string;
  declare amount: number;
  declare owner_id: string;
  declare created_at: Date;
  declare sales_order: Pick<SalesOrder, 'id' | 'so_no' | 'status'>;
  declare credit_note: { id: string; note_no: string; type: string; description: string };

  static associate(models: Record<string, any>): void {
    CreditNoteUse.belongsTo(models['SalesOrder'], { foreignKey: 'sales_order_id', as: 'sales_order', constraints: false });
    CreditNoteUse.belongsTo(models['CreditNote'], { foreignKey: 'credit_note_id', as: 'credit_note', constraints: false });
  }
}

CreditNoteUse.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    credit_note_id: { type: DataTypes.UUID, allowNull: false },
    sales_order_id: { type: DataTypes.UUID, allowNull: false },
    amount: {
      type: DataTypes.DECIMAL(18, 2),
      allowNull: false,
      get(this: CreditNoteUse) {
        return Number(this.getDataValue('amount'));
      },
    },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'credit_note_uses', underscored: true, createdAt: 'created_at', updatedAt: false }
);

export default CreditNoteUse;
