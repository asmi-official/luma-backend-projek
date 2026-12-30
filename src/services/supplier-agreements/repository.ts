import { literal, QueryTypes, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import Company from '../company/model';
import SupplierAgreement, { type AgreedPrice, type SupplierAgreementAttributes, type SupplierAgreementCreationAttributes } from './model';

const COMPANY = { model: Company, as: 'company', attributes: ['id', 'company_name', 'address', 'phone'], paranoid: false };

export const createAgreement = async (data: SupplierAgreementCreationAttributes, t: Transaction) => SupplierAgreement.create(data, { transaction: t });

export const updateAgreement = async (id: string, data: Partial<SupplierAgreementAttributes>, t?: Transaction) => SupplierAgreement.update(data, { where: { id }, transaction: t });

export const findAgreement = async (where: WhereOptions, t?: Transaction) => SupplierAgreement.findOne({ where, include: [COMPANY], transaction: t });

export const lockAgreement = async (id: string, t: Transaction) => SupplierAgreement.findByPk(id, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });

export const supplierHasAgreement = async (supplier_id: string, t: Transaction): Promise<boolean> =>
  (await SupplierAgreement.findOne({ where: { supplier_id }, attributes: ['id'], transaction: t })) !== null;

/** Kesepakatan yang berlaku di satu saat. Yang dihentikan tetap berlaku untuk kejadian sebelum dihentikan */
export const validAt = (moment: string, alias = 'a'): string =>
  `(${alias}.approved_at IS NOT NULL AND (${moment} AT TIME ZONE 'Asia/Jakarta')::date BETWEEN ${alias}.starts_on AND ${alias}.ends_on AND (${alias}.stopped_at IS NULL OR ${moment} < ${alias}.stopped_at))`;

/** Harga yang berlaku sekarang untuk PO baru ke satu supplier. Barang yang disepakati dua kali memakai yang terakhir disetujui */
export const findCurrentPrices = async (company_id: string, supplier_id: string, t: Transaction): Promise<(AgreedPrice & { agreement_no: string })[]> =>
  sequelize.query(
    `SELECT DISTINCT ON (lower(p.name)) p.name, p.unit_id, p.unit, p.pack_unit, p.pack_size::float8 AS pack_size, p.price::float8 AS price, a.agreement_no
     FROM supplier_agreements a, jsonb_to_recordset(a.prices) AS p (name text, unit_id uuid, unit text, pack_unit text, pack_size numeric, price numeric)
     WHERE a.kind = 'price' AND a.company_id = :company_id AND a.supplier_id = :supplier_id AND ${validAt('now()')}
     ORDER BY lower(p.name), a.approved_at DESC`,
    { replacements: { company_id, supplier_id }, type: QueryTypes.SELECT, transaction: t }
  );

/** Kesepakatan biaya yang berlaku di tanggal pengeluarannya */
export const findCostAgreement = async (id: string, company_id: string, spent_on: string, t: Transaction) =>
  SupplierAgreement.findOne({
    where: [{ id, company_id, kind: 'cost' }, literal(`"SupplierAgreement"."approved_at" IS NOT NULL AND ${sequelize.escape(spent_on)}::date BETWEEN "SupplierAgreement"."starts_on" AND "SupplierAgreement"."ends_on"
      AND ("SupplierAgreement"."stopped_at" IS NULL OR ${sequelize.escape(spent_on)}::date <= ("SupplierAgreement"."stopped_at" AT TIME ZONE 'Asia/Jakarta')::date)`)] as unknown as WhereOptions,
    transaction: t,
  });
