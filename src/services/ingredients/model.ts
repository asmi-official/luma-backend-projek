import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// bahan baku: barang yang tidak dijual langsung tapi terpakai saat produk terjual,
// mis. beras 100 kg yang dipakai nasi goreng dan nasi uduk
export interface IngredientAttributes {
  id: string;
  name: string;
  unit_id: string;   // satuan stok, menunjuk flex_params type_param = UNIT
  stock: number;     // dalam satuan unit_id, boleh pecahan
  user_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface IngredientCreationAttributes
  extends Optional<IngredientAttributes, 'id' | 'stock' | 'deleted_at' | 'deleted_by'> {}

class Ingredient
  extends Model<IngredientAttributes, IngredientCreationAttributes>
  implements IngredientAttributes
{
  declare id: string;
  declare name: string;
  declare unit_id: string;
  declare stock: number;
  declare user_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;

  static associate(models: Record<string, any>): void {
    Ingredient.belongsTo(models['FlexParam'], {
      foreignKey: 'unit_id',
      targetKey: 'id',
      as: 'unit',
      constraints: false,
    });

    Ingredient.hasMany(models['ProductIngredient'], {
      foreignKey: 'ingredient_id',
      as: 'products',
      constraints: false,
    });
  }
}

Ingredient.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    unit_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    stock: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
      defaultValue: 0,
      // DECIMAL dibaca postgres sebagai string
      get() {
        return Number(this.getDataValue('stock'));
      },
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
    tableName: 'ingredients',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
  }
);

export default Ingredient;
