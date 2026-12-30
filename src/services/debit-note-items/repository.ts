import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../databases';
import { validAt } from '../supplier-agreements/repository';
import DebitNoteItem, { type DebitNoteItemCreationAttributes } from './model';

export const replaceNoteItems = async (debit_note_id: string, items: DebitNoteItemCreationAttributes[], t: Transaction): Promise<void> => {
  await DebitNoteItem.destroy({ where: { debit_note_id }, transaction: t });
  await DebitNoteItem.bulkCreate(items, { transaction: t });
};

/**
 * Per barang PO: yang datang (tanpa pengganti return), yang uangnya kembali atau akan kembali lewat return, dan yang sudah ada di
 * debit note lain. Bergabung ke alias i dari purchase_order_items.
 */
const COUNTED = `
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(ri.quantity), 0) AS quantity FROM purchase_receipt_items ri
    JOIN purchase_receipts pr ON pr.id = ri.purchase_receipt_id AND pr.return_order_id IS NULL WHERE ri.purchase_order_item_id = i.id
  ) received
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(ro.quantity), 0) AS quantity FROM return_order_items ro
    JOIN return_orders r ON r.id = ro.return_order_id AND r.status <> 'cancelled' AND r.resolution = 'refund' WHERE ro.purchase_order_item_id = i.id
  ) refunded
  CROSS JOIN LATERAL (
    SELECT COALESCE(SUM(d.quantity), 0) AS quantity, SUM(d.amount) / SUM(d.quantity) AS difference, COALESCE(bool_or(n.status IN ('proposed', 'revising')), false) AS is_waiting
    FROM debit_note_items d JOIN debit_notes n ON n.id = d.debit_note_id AND n.status <> 'cancelled' AND n.id IS DISTINCT FROM CAST(:except AS uuid)
    WHERE d.purchase_order_item_id = i.id
  ) claimed`;

export type ClaimableGoods = {
  item_id: string;
  order_id: string;
  po_no: string;
  supplier_id: string;
  supplier_name: string;
  ordered_at: Date;
  name: string;
  unit: string;
  pack_unit: string | null;
  pack_size: number | null;
  /** Harga di PO, per satuan stok */
  billed_price: number;
  received: number;
  refunded: number;
  /** Yang belum ditagih: diterima dikurangi return dan debit note lain */
  quantity: number;
  /** Harga kesepakatan di tanggal PO-nya; null = belum ada kesepakatan */
  agreed_price: number | null;
  agreement_id: string | null;
  agreement_no: string | null;
};

type Scope = { company_ids?: string[]; order_ids?: string[]; search?: string; except?: string | null };

const MAX_ORDERS = 50;
const NUMBERS = ['pack_size', 'billed_price', 'received', 'refunded', 'quantity', 'agreed_price'] as const;

/**
 * Barang PO yang sudah datang dan belum ditagih, dengan harga kesepakatan yang berlaku di tanggal PO-nya. Yang disepakati dua
 * kali memakai yang terakhir disetujui. `onlyDearer` = hanya yang lebih mahal dari kesepakatan, tanpa batas jumlah PO.
 */
export const findClaimableGoods = async ({ company_ids, order_ids, search, except = null }: Scope, { onlyDearer = false } = {}, t?: Transaction): Promise<ClaimableGoods[]> => {
  if (company_ids?.length === 0 || order_ids?.length === 0) return [];
  const rows = await sequelize.query<ClaimableGoods>(
    `WITH goods AS (
       SELECT i.id AS item_id, o.id AS order_id, o.po_no, o.supplier_id, o.supplier_name, o.created_at AS ordered_at, i.name, i.unit, i.pack_unit, i.pack_size,
         i.price AS billed_price, received.quantity AS received, refunded.quantity AS refunded, received.quantity - refunded.quantity - claimed.quantity AS quantity,
         agreed.price AS agreed_price, agreed.id AS agreement_id, agreed.agreement_no
       FROM purchase_orders o JOIN purchase_order_items i ON i.purchase_order_id = o.id ${COUNTED}
       ${onlyDearer ? '' : 'LEFT'} JOIN LATERAL (
         SELECT a.id, a.agreement_no, p.price FROM supplier_agreements a, jsonb_to_recordset(a.prices) AS p (name text, price numeric)
         WHERE a.kind = 'price' AND a.supplier_id = o.supplier_id AND a.company_id = o.company_id AND lower(p.name) = lower(i.name) AND ${validAt('o.created_at')}
         ORDER BY a.approved_at DESC LIMIT 1
       ) agreed ON true
       WHERE o.status IN ('partial', 'received') AND NOT i.is_bonus
         ${company_ids ? 'AND o.company_id IN (:company_ids)' : ''} ${order_ids ? 'AND o.id IN (:order_ids)' : ''}
         ${search ? 'AND (o.po_no ILIKE :pattern OR o.supplier_name ILIKE :pattern)' : ''}
     ), ranked AS (
       SELECT *, ROUND(quantity * GREATEST(billed_price - agreed_price, 0)) AS difference FROM goods WHERE quantity > 0
     ), listed AS (
       SELECT *, DENSE_RANK() OVER (ORDER BY ordered_at DESC, order_id) AS place, COALESCE(SUM(difference) OVER (PARTITION BY order_id), 0) > 0 AS is_dearer FROM ranked
     )
     SELECT * FROM listed WHERE ${onlyDearer ? 'difference > 0' : `is_dearer OR place <= ${MAX_ORDERS}`} ORDER BY is_dearer DESC, ordered_at DESC, order_id, name`,
    { replacements: { company_ids: company_ids ?? [], order_ids: order_ids ?? [], pattern: `%${(search ?? '').replace(/[\\%_]/g, '\\$&')}%`, except }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map((row) => ({ ...row, ...Object.fromEntries(NUMBERS.map((key) => [key, row[key] === null ? null : Number(row[key])])) }));
};

export type ClaimedPrice = { unclaimed: number; agreed_price: number; is_waiting: boolean };

/** Barang PO yang salah harganya sudah ditagih: return-nya dinilai dengan harga yang benar, kecuali untuk jumlah yang belum ditagih */
export const findClaimedPrices = async (order_ids: string[], t: Transaction, own_return_id: string | null = null): Promise<Map<string, ClaimedPrice>> => {
  if (order_ids.length === 0) return new Map();
  const rows = await sequelize.query<{ id: string; unclaimed: string; agreed_price: string; is_waiting: boolean }>(
    `SELECT i.id, GREATEST(0, received.quantity - refunded.quantity - claimed.quantity + COALESCE(own.quantity, 0)) AS unclaimed, i.price - claimed.difference AS agreed_price, claimed.is_waiting
     FROM purchase_order_items i ${COUNTED}
     LEFT JOIN LATERAL (SELECT SUM(ro.quantity) AS quantity FROM return_order_items ro WHERE ro.purchase_order_item_id = i.id AND ro.return_order_id = CAST(:own_return_id AS uuid)) own ON true
     WHERE i.purchase_order_id IN (:order_ids) AND claimed.quantity > 0`,
    { replacements: { order_ids, own_return_id, except: null }, type: QueryTypes.SELECT, transaction: t }
  );
  return new Map(rows.map(({ id, unclaimed, agreed_price, is_waiting }) => [id, { unclaimed: Number(unclaimed), agreed_price: Number(agreed_price), is_waiting }]));
};

/**
 * Harga beli stok yang masuk sebelum debit note-nya disetujui supplier disamakan dengan harga yang benar. Penjualan yang sudah tercatat
 * tidak berubah. Membalas id stok masuk yang berubah.
 */
export const correctStockCosts = async (debit_note_id: string, updated_by: string, t: Transaction): Promise<string[]> => {
  const rows = await sequelize.query<{ id: string }>(
    `UPDATE inventories v SET unit_cost = c.unit_cost, updated_by = :updated_by, updated_at = now()
     FROM (
       SELECT ri.inventory_id, ROUND(d.agreed_price * ri.quantity / (ri.quantity + ri.bonus_quantity), 6) AS unit_cost
       FROM debit_note_items d JOIN debit_notes n ON n.id = d.debit_note_id
       JOIN purchase_receipt_items ri ON ri.purchase_order_item_id = d.purchase_order_item_id AND ri.inventory_id IS NOT NULL AND ri.quantity > 0
       JOIN purchase_receipts pr ON pr.id = ri.purchase_receipt_id AND pr.created_at <= n.approved_at
       WHERE d.debit_note_id = :debit_note_id
     ) c WHERE v.id = c.inventory_id AND v.deleted_at IS NULL AND v.unit_cost > c.unit_cost RETURNING v.id`,
    { replacements: { debit_note_id, updated_by }, type: QueryTypes.SELECT, transaction: t }
  );
  return rows.map(({ id }) => id);
};
