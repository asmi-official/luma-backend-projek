import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// penghubung inventory dan produk (many to many): berapa yang terpakai setiap 1 produk.
// unit_id boleh beda dari satuan stoknya selama sejenis (stok kg, takaran gram)
export interface InventoryItemAttributes {
  id: string;
  inventory_id: string;
  product_id: string;
  quantity: number;
  unit_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface InventoryItemCreationAttributes
  extends Optional<InventoryItemAttributes, 'id' | 'deleted_at' | 'deleted_by'> {}

class InventoryItem
  extends Model<InventoryItemAttributes, InventoryItemCreationAttributes>
  implements InventoryItemAttributes
{
  declare id: string;
  declare inventory_id: string;
  declare product_id: string;
  declare quantity: number;
  declare unit_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    InventoryItem.belongsTo(models['Inventory'], {
      foreignKey: 'inventory_id',
      targetKey: 'id',
      as: 'inventory',
      constraints: false,
    });

    InventoryItem.belongsTo(models['Product'], {
      foreignKey: 'product_id',
      targetKey: 'id',
      as: 'product',
      constraints: false,
    });

    InventoryItem.belongsTo(models['FlexParam'], {
      foreignKey: 'unit_id',
      targetKey: 'id',
      as: 'unit',
      constraints: false,
    });
  }
}

InventoryItem.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    inventory_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    quantity: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
      // DECIMAL dibaca dari postgres sebagai string
      get() {
        return Number(this.getDataValue('quantity'));
      },
    },
    unit_id: {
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
    tableName: 'inventory_items',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default InventoryItem;
