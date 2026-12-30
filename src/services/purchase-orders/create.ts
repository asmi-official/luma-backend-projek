import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { resolveBranch, resolveCompanyCode, resolveOwnerId } from '../access/service';
import type Company from '../company/model';
import { signerName } from '../delivery-orders/lock';
import { findKnownMaterials } from '../inventory/repository';
import { collectUsageIds, findUnits, parseUsage } from '../inventory/service';
import { generateSerialNumbers } from '../naming-series/service';
import { findProductsByIds } from '../products/repository';
import type { PurchaseOrderItemCreationAttributes } from '../purchase-order-items/model';
import { findSupplierById } from '../suppliers/repository';
import { OWNER_ROLE } from '../users/model';
import { createPurchaseOrder } from './repository';
import type { CreatePurchaseOrderInput } from './types';
import { parsePurchaseOrder, type OrderLine } from './validation';

/** Supplier milik cabang pemesan; yang nonaktif tidak bisa dipesan lagi */
const readSupplier = async (id: string, branch: Company, t: Transaction) => {
  const supplier = await findSupplierById(id, t);
  if (!supplier || supplier.header_id !== branch.id) throw invalid('supplier_id', 'Supplier tidak ditemukan di cabang ini');
  if (!supplier.active) throw invalid('supplier_id', 'Supplier ini sudah nonaktif');
  const { contact_name, phone, address, bank_name, bank_account_no, bank_account_name } = supplier;
  if (!contact_name || !phone || !address || !bank_name || !bank_account_no || !bank_account_name) {
    throw invalid('supplier_id', 'Data supplier belum lengkap. Lengkapi dulu di menu Supplier');
  }
  return {
    supplier_id: supplier.id,
    supplier_name: supplier.company_name,
    supplier_contact: contact_name,
    supplier_phone: phone,
    supplier_address: address,
    bank_name,
    bank_account_no,
    bank_account_name,
  };
};

/** Bonus dari barang yang juga dibeli di PO ini cukup diketik namanya; satuan dan takarannya sama dengan yang dibeli */
const fillBonuses = (lines: OrderLine[]): OrderLine[] =>
  lines.map((line) => {
    const bought = line.is_bonus && lines.find(({ name, is_bonus }) => !is_bonus && name.toLowerCase() === line.name.toLowerCase());
    return bought ? { ...line, unit_id: bought.unit_id, products: bought.products } : line;
  });

/** Bahan yang sudah dikenal memakai satuan dan takaran yang tersimpan; bahan baru wajib menyebutkan keduanya */
const resolveLines = async (lines: OrderLine[], branch: Company, t: Transaction): Promise<Omit<PurchaseOrderItemCreationAttributes, 'purchase_order_id' | 'owner_id'>[]> => {
  const names = lines.map(({ name }) => name.toLowerCase());
  const known = new Map((await findKnownMaterials(branch.id, { names, limit: names.length }, t)).map((material) => [material.name.toLowerCase(), material]));
  const fresh = lines.filter(({ name }) => !known.has(name.toLowerCase()));

  const units = await findUnits(fresh.flatMap(({ unit_id, products }) => [...(unit_id ? [unit_id] : []), ...collectUsageIds(products, 'unit_id')]), t);
  const products = await findProductsByIds(fresh.flatMap((line) => collectUsageIds(line.products, 'product_id')), branch.owner_id!, t);
  const allowedIds = new Set(products.filter(({ company_id }) => company_id === branch.id).map(({ id }) => id));

  return lines.map(({ name, unit_id, products: usage, ...bought }, i) => {
    const material = known.get(name.toLowerCase());
    const assertPack = (stockUnit: string): void => {
      if (bought.pack_unit?.toLowerCase() === stockUnit.toLowerCase()) throw invalid(`items[${i}].pack_unit`, 'Satuan besar harus berbeda dari satuannya');
    };
    if (material) {
      if (unit_id && unit_id !== material.unit_id) throw invalid(`items[${i}].name`, `${material.name} sudah ada dengan satuan ${material.unit}. Pilih dari daftar barang`);
      assertPack(material.unit);
      return { name: material.name, unit_id: material.unit_id, unit: material.unit, products: material.products, ...bought };
    }
    const unit = unit_id ? units.get(unit_id) : undefined;
    if (!unit) throw invalid(`items[${i}].unit_id`, unit_id ? 'Satuan tidak ditemukan' : 'Bahan baru wajib diisi satuannya');
    assertPack(unit.value_param);
    return { name, unit_id: unit.id, unit: unit.value_param, products: parseUsage(usage, { stockUnit: unit, units, allowedIds }, `items[${i}].products`), ...bought };
  });
};

/** Mencatat PO yang langsung terbit; membalas id-nya supaya PDF bisa dikirim sesudah transaksinya selesai */
export const issuePurchaseOrder = async (input: CreatePurchaseOrderInput | undefined, requester: JwtPayload): Promise<string> => {
  const { company_id, supplier_id, lines, ...agreement } = parsePurchaseOrder(input);
  const id = randomUUID();
  await sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    const branch = await resolveBranch(requester, owner_id, company_id, t);
    if (!branch.address?.trim()) throw invalid('company_id', 'Alamat cabang ini belum diisi. Lengkapi dulu di menu Cabang');
    const supplier = await readSupplier(supplier_id, branch, t);
    const items = await resolveLines(fillBonuses(lines), branch, t);

    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [po_no] = await generateSerialNumbers({ type_naming_series: 'PURCHASE_ORDER', owner_id, prefix: 'PO', year: new Date().getFullYear(), company_code }, 1, t);
    await createPurchaseOrder(
      {
        id,
        po_no: po_no!,
        ...agreement,
        ...supplier,
        delivery_address: branch.address.trim(),
        issued_by: await signerName(requester, t),
        company_id: branch.id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      items.map((item) => ({ ...item, purchase_order_id: id, owner_id })),
      t
    );
  });
  return id;
};
