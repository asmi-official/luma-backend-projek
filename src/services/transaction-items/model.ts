import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';
import { readPrice } from '../../utils/pack';

// nama dan harga disalin saat dijual, jadi riwayat tidak ikut berubah saat produknya diedit
export interface TransactionItemAttributes {
  id: string;
  transaction_id: string;
  product_id: string | null;      // kosong = barang gratis SO yang bukan produk
  product_name: string;
  quantity: number;
  normal_price: string | number;  // harga satuan sebelum promo
  price: string | number;         // harga satuan yang dibayar
  cost_price: string | number;    // harga modal, untuk menghitung laba
  promo_id?: string | null;
  made_to_order: boolean;         // dibuat saat dipesan, jadi bahannya yang terpotong
  owner_id: string;
}

export interface TransactionItemCreationAttributes extends Optional<TransactionItemAttributes, 'id' | 'promo_id' | 'made_to_order'> {}

class TransactionItem
  extends Model<TransactionItemAttributes, TransactionItemCreationAttributes>
  implements TransactionItemAttributes
{
  declare id: string;
  declare transaction_id: string;
  declare product_id: string | null;
  declare product_name: string;
  declare quantity: number;
  declare normal_price: string;
  declare price: string;
  declare cost_price: string;
  declare promo_id: string | null;
  declare made_to_order: boolean;
  declare owner_id: string;
}

TransactionItem.init(
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    transaction_id: { type: DataTypes.UUID, allowNull: false },
    product_id: { type: DataTypes.UUID, allowNull: true },
    product_name: { type: DataTypes.STRING(255), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    normal_price: {
      type: DataTypes.DECIMAL,
      allowNull: false,
      get() {
        return readPrice(this.getDataValue('normal_price'));
      },
    },
    price: {
      type: DataTypes.DECIMAL,
      allowNull: false,
      get() {
        return readPrice(this.getDataValue('price'));
      },
    },
    cost_price: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    promo_id: { type: DataTypes.UUID, allowNull: true },
    made_to_order: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    owner_id: { type: DataTypes.UUID, allowNull: false },
  },
  { sequelize, tableName: 'transaction_items', underscored: true, timestamps: false }
);

export default TransactionItem;
