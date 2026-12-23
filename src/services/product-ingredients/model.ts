import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

// takaran: berapa bahan yang terpakai setiap 1 produk terjual.
// unit_id boleh beda dari satuan stok bahannya selama sejenis (stok kg, takaran gram)
export interface ProductIngredientAttributes {
  id: string;
  product_id: string;
  ingredient_id: string;
  quantity: number;
  unit_id: string;
  owner_id: string;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
}

export interface ProductIngredientCreationAttributes
  extends Optional<ProductIngredientAttributes, 'id'> {}

class ProductIngredient
  extends Model<ProductIngredientAttributes, ProductIngredientCreationAttributes>
  implements ProductIngredientAttributes
{
  declare id: string;
  declare product_id: string;
  declare ingredient_id: string;
  declare quantity: number;
  declare unit_id: string;
  declare owner_id: string;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;

  static associate(models: Record<string, any>): void {
    ProductIngredient.belongsTo(models['Product'], {
      foreignKey: 'product_id',
      targetKey: 'id',
      as: 'product',
      constraints: false,
    });

    ProductIngredient.belongsTo(models['Ingredient'], {
      foreignKey: 'ingredient_id',
      targetKey: 'id',
      as: 'ingredient',
      constraints: false,
    });

    ProductIngredient.belongsTo(models['FlexParam'], {
      foreignKey: 'unit_id',
      targetKey: 'id',
      as: 'unit',
      constraints: false,
    });
  }
}

ProductIngredient.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    ingredient_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    quantity: {
      type: DataTypes.DECIMAL(18, 6),
      allowNull: false,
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
  },
  {
    sequelize,
    tableName: 'product_ingredients',
    underscored: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

export default ProductIngredient;
