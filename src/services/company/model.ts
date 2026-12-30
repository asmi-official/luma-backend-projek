import { DataTypes, Model, Optional } from 'sequelize';
import sequelize from '../../databases';

/** branch = pusat atau cabang; supplier = pemasok bahan, header_id menunjuk ke cabang yang membeli darinya */
export type CompanyType = 'branch' | 'supplier';

export interface CompanyAttributes {
  id: string;
  company_type: CompanyType;
  company_name: string;
  company_code: string;
  company_cabang: boolean;
  address?: string | null;
  phone?: string | null;
  contact_name?: string | null; // penanggung jawab, baru dipakai supplier
  email?: string | null;       // baru dipakai supplier
  active: boolean;             // baru dipakai supplier: false = tidak dipakai lagi, datanya tetap ada
  open_time?: string | null;   // TIME → 'HH:mm:ss', jam operasional buka
  close_time?: string | null;  // jam operasional tutup
  tax_rate: string | number;   // persen pajak di Kasir, 0 = tanpa pajak
  bank_name?: string | null;   // rekening untuk transfer Sales Order; ketiganya terisi atau ketiganya kosong
  bank_account_no?: string | null;
  bank_account_name?: string | null;
  business_type_id: string;    // flex_params BUSINESS_TYPE: Layanan & Penjualan, Supply Chain, atau Keduanya
  user_id: string;
  owner_id?: string | null;
  header_id?: string | null;
  created_at?: Date;
  created_by: string;
  updated_at?: Date;
  updated_by: string;
  deleted_at?: Date | null;
  deleted_by?: string | null;
}

export interface CompanyCreationAttributes
  extends Optional<
    CompanyAttributes,
    | 'id'
    | 'company_type'
    | 'company_cabang'
    | 'address'
    | 'phone'
    | 'contact_name'
    | 'email'
    | 'active'
    | 'open_time'
    | 'close_time'
    | 'tax_rate'
    | 'bank_name'
    | 'bank_account_no'
    | 'bank_account_name'
    | 'owner_id'
    | 'header_id'
    | 'deleted_at'
    | 'deleted_by'
  > {}

class Company extends Model<CompanyAttributes, CompanyCreationAttributes> implements CompanyAttributes {
  declare id: string;
  declare company_type: CompanyType;
  declare company_name: string;
  declare company_code: string;
  declare company_cabang: boolean;
  declare address: string | null;
  declare phone: string | null;
  declare contact_name: string | null;
  declare email: string | null;
  declare active: boolean;
  declare open_time: string | null;
  declare close_time: string | null;
  declare tax_rate: string;
  declare business_type_id: string;
  declare bank_name: string | null;
  declare bank_account_no: string | null;
  declare bank_account_name: string | null;
  declare user_id: string;
  declare owner_id: string | null;
  declare header_id: string | null;
  declare created_at: Date;
  declare created_by: string;
  declare updated_at: Date;
  declare updated_by: string;
  declare deleted_at: Date | null;
  declare deleted_by: string | null;
}

Company.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    company_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'branch' },
    company_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Nama perusahaan wajib diisi' },
        notEmpty: { msg: 'Nama perusahaan tidak boleh kosong' },
      },
    },
    // kode singkat perusahaan, dipakai sebagai bagian nomor dokumen (SKU, invoice, dll).
    // digenerate acak oleh server (4 karakter A-Z/0-9), bukan dikirim client
    company_code: {
      type: DataTypes.STRING(4),
      allowNull: false,
      validate: {
        notNull: { msg: 'Kode perusahaan wajib diisi' },
        notEmpty: { msg: 'Kode perusahaan tidak boleh kosong' },
        is: {
          args: /^[A-Z0-9]{4}$/,
          msg: 'Kode perusahaan harus 4 karakter huruf kapital atau angka',
        },
      },
    },
    // true = baris ini adalah cabang, header_id menunjuk ke company pusatnya
    company_cabang: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    // detail lokasi & jam operasional. dipakai terutama oleh cabang,
    // tapi pusat juga boleh mengisinya
    address: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },
    phone: {
      type: DataTypes.STRING(30),
      allowNull: true,
      defaultValue: null,
    },
    contact_name: { type: DataTypes.STRING(150), allowNull: true },
    email: { type: DataTypes.STRING(255), allowNull: true },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    open_time: {
      type: DataTypes.TIME,
      allowNull: true,
      defaultValue: null,
    },
    close_time: {
      type: DataTypes.TIME,
      allowNull: true,
      defaultValue: null,
    },
    tax_rate: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: false,
      defaultValue: 0,
    },
    business_type_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    bank_name: { type: DataTypes.STRING(100), allowNull: true },
    bank_account_no: { type: DataTypes.STRING(30), allowNull: true },
    bank_account_name: { type: DataTypes.STRING(150), allowNull: true },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      validate: {
        notNull: { msg: 'User ID wajib diisi' },
        isUUID: { args: 4, msg: 'User ID harus berupa UUID valid' },
      },
    },
    owner_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    header_id: {
      type: DataTypes.UUID,
      allowNull: true,
      defaultValue: null,
    },
    created_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Created by wajib diisi' },
        notEmpty: { msg: 'Created by tidak boleh kosong' },
      },
    },
    updated_by: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notNull: { msg: 'Updated by wajib diisi' },
        notEmpty: { msg: 'Updated by tidak boleh kosong' },
      },
    },
    deleted_by: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    sequelize,
    tableName: 'companies',
    underscored: true,
    paranoid: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    deletedAt: 'deleted_at',
    // hampir semua kode membaca companies sebagai cabang, jadi supplier hanya terbaca kalau diminta
    defaultScope: { where: { company_type: 'branch' } },
    scopes: { supplier: { where: { company_type: 'supplier' } } },
  }
);

export default Company;
