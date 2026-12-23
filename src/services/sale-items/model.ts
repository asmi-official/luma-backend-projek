import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

export interface SaleItemAttributes {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;   // snapshot, supaya riwayat tidak berubah saat produknya diedit
  quantity: number;
  unit_price: string;     // snapshot harga jual (DECIMAL → string)
  subtotal: string;
  owner_id: string;
  created_at?: Date;
  updated_at?: Date;
}

export interface SaleItemCreationAttributes extends Optional<SaleItemAttributes, 'id'> {}

class SaleItem extends Model<SaleItemAttributes, SaleItemCreationAttributes> implements SaleItemAttributes {
  declare id: string;
  declare sale_id: string;
  declare product_id: string;
  declare product_name: string;
  declare quantity: number;
  declare unit_price: string;
  declare subtotal: string;
  declare owner_id: string;
  declare created_at: Date;
  declare updated_at: Date;
}

SaleItem.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    sale_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    product_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    unit_price: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    subtotal: {
      type: DataTypes.DECIMAL(14, 2),
      allowNull: false,
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: 'sale_items',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

export default SaleItem;
