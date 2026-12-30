import type { Transaction } from 'sequelize';
import { ConflictError, invalid } from '../../../utils/app-error';
import { toUnitPrice } from '../../../utils/pack';
import { rupiah } from '../../../utils/pdf';
import { assertUuid } from '../../../utils/quantity';
import { findClaimableGoods, replaceNoteItems, type ClaimableGoods } from '../../debit-note-items/repository';
import { lockOwnPurchaseOrder } from '../../purchase-orders/lock';
import type PurchaseOrder from '../../purchase-orders/model';
import { parsePrice } from '../../purchase-orders/validation';
import { readJson } from '../../return-orders/validation';
import { requireText } from '../../sales-orders/validation';
import type { ClaimSource } from './types';

type Correction = { price: number | null; path: string };

/** Harga benar per barang, dalam satuan yang dibeli. null = memakai kesepakatannya */
const parseCorrections = (value: unknown): Map<string, Correction> => {
  const items = readJson(value);
  if (!Array.isArray(items) || items.length === 0) throw invalid('items', 'Pilih barang yang harganya salah');
  return new Map(
    items.map((item, i) => {
      const path = `items[${i}].price`;
      const isEmpty = item?.price === undefined || item?.price === null || item?.price === '';
      return [assertUuid(item?.item_id, `items[${i}].item_id`, 'Barang').toLowerCase(), { price: isEmpty ? null : parsePrice(item.price, path, 'Harga yang benar wajib diisi dalam rupiah'), path }];
    })
  );
};

const correct = (goods: ClaimableGoods, { price, path }: Correction) => {
  const typed = price === null ? null : goods.pack_size ? toUnitPrice(price, goods.pack_size) : price;
  const agreed_price = typed ?? goods.agreed_price;
  if (agreed_price === null) throw invalid(path, `Harga ${goods.name} yang benar wajib diisi`);
  if (agreed_price >= goods.billed_price) throw invalid(path, `Harga ${goods.name} yang benar harus lebih murah dari harga di PO`);
  const amount = Math.round(goods.quantity * (goods.billed_price - agreed_price));
  if (amount < 1) throw invalid(path, `Selisih ${goods.name} kurang dari Rp1`);
  return {
    purchase_order_item_id: goods.item_id,
    quantity: goods.quantity,
    billed_price: goods.billed_price,
    agreed_price,
    amount,
    // yang diketik sama dengan kesepakatannya tetap memakai kesepakatan itu
    supplier_agreement_id: agreed_price === goods.agreed_price ? goods.agreement_id : null,
  };
};

const readItems = async (order: PurchaseOrder, corrections: Map<string, Correction>, note_id: string, t: Transaction) => {
  const goods = new Map((await findClaimableGoods({ order_ids: [order.id], except: note_id }, {}, t)).map((row) => [row.item_id, row]));
  return [...corrections].map(([id, correction]) => {
    const item = order.items.find((row) => row.id === id);
    if (!item) throw invalid('items', 'Ada barang yang tidak ada di PO ini');
    const row = goods.get(id);
    if (!row) throw new ConflictError(`${item.name} dari PO ini belum datang, sudah dikembalikan, atau sudah ditagih`);
    return correct(row, correction);
  });
};

/** Harga di PO lebih mahal dari yang benar. Yang ditagih hanya barang yang sudah diterima dan tidak dikembalikan */
export const priceSource: ClaimSource = {
  prepare: async ({ input, proof, saved_proof, note_id, requester }, t) => {
    const corrections = parseCorrections(input.items);
    const order = await lockOwnPurchaseOrder(input.purchase_order_id as string, requester, t);
    const items = await readItems(order, corrections, note_id, t);
    const isManual = items.some(({ supplier_agreement_id }) => supplier_agreement_id === null);
    if (isManual && !proof && !saved_proof) throw invalid('proof', 'Bukti harga yang benar wajib diisi, karena belum ada di kesepakatan');
    const amount = items.reduce((sum, item) => sum + item.amount, 0);
    const { id: purchase_order_id, owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone } = order;
    return {
      party: { owner_id, company_id, supplier_id, supplier_name, supplier_contact, supplier_phone },
      claimed: { type: 'price', purchase_order_id, amount, description: isManual ? requireText(input.description, 'description', 'Penjelasan', 200) : null },
      summary: `Selisih harga ${items.length} barang ${order.po_no}, ${rupiah(amount)}`,
      save: () => replaceNoteItems(note_id, items.map((item) => ({ ...item, debit_note_id: note_id, owner_id })), t),
    };
  },
  // jumlahnya dihitung dari debit note yang tidak batal, jadi tidak ada yang perlu dilepas
  release: async () => undefined,
};
