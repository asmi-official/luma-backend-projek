import { randomUUID } from 'node:crypto';
import { Op, type Transaction, type WhereOptions } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid, NotFoundError } from '../../utils/app-error';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid, formatQuantity, roundQuantity } from '../../utils/quantity';
import { wibDate } from '../../utils/time';
import { assertBranchAccess, branchScope, resolveCompanyCode, resolveOwnerId } from '../access/service';
import { signerName } from '../delivery-orders/lock';
import { restoreStock, takeStock } from '../inventory/stock';
import { generateSerialNumbers } from '../naming-series/service';
import { lockOwnPurchaseOrder, saveOrderFile } from '../purchase-orders/lock';
import type PurchaseOrder from '../purchase-orders/model';
import { parseTransferProof } from '../purchase-orders/payment';
import { acceptedLine, parseSupplierNote, saveArrival } from '../purchase-orders/receipt';
import type { ReceiveGoodsInput } from '../purchase-orders/types';
import { parseItemAmounts, parseReceipt } from '../purchase-orders/validation';
import { recordOrderRefund } from '../purchases/purchase-order';
import type ReturnOrder from '../return-orders/model';
import { createReturnOrder, updateReturnOrder } from '../return-orders/repository';
import type { ReturnOrderListQuery } from '../return-orders/types';
import { parseResolution, parseReturnStatus, splitRefund } from '../return-orders/validation';
import { parseReason, requireText } from '../sales-orders/validation';
import { OWNER_ROLE } from '../users/model';
import { findAllPurchaseReturns, findPurchaseReturn, findReturnableAmounts, findReturnableOrders, searchPurchaseReturns } from './repository';
import type { CreatePurchaseReturnInput } from './types';

const NOT_FOUND = 'Return tidak ditemukan';
type File = Express.Multer.File | undefined;

const readOwnReturn = async (id: string, requester: JwtPayload, t: Transaction): Promise<ReturnOrder> => {
  const owner_id = await resolveOwnerId(requester, t);
  const found = await findPurchaseReturn({ id: assertUuid(id, 'id', 'Return'), owner_id }, t);
  if (!found) throw new NotFoundError(NOT_FOUND);
  await assertBranchAccess(requester, found.company_id, t, NOT_FOUND);
  return found;
};

export const getPurchaseReturnService = (id: string, requester: JwtPayload) => sequelize.transaction((t) => readOwnReturn(id, requester, t));

export const getPurchaseReturnsService = async (requester: JwtPayload, { status, company_id, search }: ReturnOrderListQuery, page: number, limit: number) => {
  const state = parseReturnStatus(status);
  return sequelize.transaction(async (t) => {
    const conditions: WhereOptions[] = [await branchScope(requester, await resolveOwnerId(requester, t), company_id, t)];
    if (state) conditions.push({ status: state });
    if (search?.trim()) conditions.push(searchPurchaseReturns(search.trim()));
    return findAllPurchaseReturns({ [Op.and]: conditions }, page, limit, t);
  });
};

/** PO yang bisa dipilih di form, dengan jumlah tiap barang yang masih bisa dikembalikan */
export const getReturnableOrdersService = async (requester: JwtPayload, { company_id, search }: ReturnOrderListQuery, page: number, limit: number) =>
  sequelize.transaction(async (t) => {
    const scope = await branchScope(requester, await resolveOwnerId(requester, t), company_id, t);
    const { rows, count } = await findReturnableOrders(scope, search?.trim(), page, limit, t);
    const rest = await findReturnableAmounts(rows.map(({ id }) => id), t);
    return {
      count,
      rows: rows.map(({ id, po_no, supplier_name, supplier_contact, paid_at, items }) => ({
        id,
        po_no,
        supplier_name,
        supplier_contact,
        is_paid: paid_at !== null,
        items: items.map(({ id: item_id, name, unit }) => ({ item_id, name, unit, rest: rest.get(item_id) ?? 0 })),
      })),
    };
  });

const assertReturnable = async (order: PurchaseOrder, amounts: Map<string, number>, t: Transaction): Promise<void> => {
  const available = await findReturnableAmounts([order.id], t);
  for (const [id, amount] of amounts) {
    const item = order.items.find((row) => row.id === id);
    if (!item) throw invalid('items', 'Ada barang yang tidak ada di PO ini');
    const rest = available.get(id) ?? 0;
    if (amount > rest) throw new ConflictError(`${item.name} dari PO ini tinggal ${formatQuantity(rest)} ${item.unit} yang bisa dikembalikan`);
  }
};

/** Stok masuk milik satu barang PO, dari semua kedatangannya */
const batchesOf = (order: PurchaseOrder, item_id: string): string[] =>
  order.receipts.flatMap(({ items }) => items.filter(({ purchase_order_item_id }) => purchase_order_item_id === item_id).flatMap(({ inventory_id }) => inventory_id ?? []));

/** Yang terbit tidak bisa diubah atau dihapus. Stoknya langsung berkurang, karena barangnya kembali ke supplier */
export const createPurchaseReturnService = async (input: CreatePurchaseReturnInput = {}, file: File, requester: JwtPayload) => {
  const order_id = assertUuid(input.purchase_order_id, 'purchase_order_id', 'PO');
  const amounts = parseItemAmounts(input.items, 'dikembalikan');
  const agreement = {
    reason: requireText(input.reason, 'reason', 'Alasan', 200),
    approved_by: requireText(input.approved_by, 'approved_by', 'Nama yang menyetujui', 100),
    resolution: parseResolution(input.resolution),
  };
  const photo = parseEvidence(file, 'photo', 'Foto barang', 'barang-return');
  const id = randomUUID();
  return sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(order_id, requester, t);
    await assertReturnable(order, amounts, t);
    if (agreement.resolution === 'refund' && !order.paid_at) throw new ConflictError('PO ini belum dibayar, jadi belum ada uang yang bisa kembali. Pilih barang pengganti');

    const { owner_id, company_id } = order;
    const returned = order.items.flatMap((item) => (amounts.has(item.id) ? [{ item, quantity: amounts.get(item.id)! }] : []));
    await takeStock(
      returned.map(({ item: { id: item_id, name, unit }, quantity }) => ({ name, unit, quantity, inventory_ids: batchesOf(order, item_id) })),
      requester.email,
      t
    );
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [return_no] = await generateSerialNumbers({ type_naming_series: 'RETURN_ORDER', owner_id, prefix: 'RT', year: new Date().getFullYear(), company_code }, 1, t);
    await createReturnOrder(
      {
        id,
        return_no: return_no!,
        type: 'purchase',
        ...agreement,
        purchase_order_id: order.id,
        photo_url: (await saveOrderFile(photo, id, 'FILE_RETURN_ORDER', requester, t)).url,
        issued_by: await signerName(requester, t),
        company_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      returned.map(({ item, quantity }) => ({ return_order_id: id, purchase_order_item_id: item.id, quantity, owner_id })),
      t
    );
    return readOwnReturn(id, requester, t);
  });
};

/** PO-nya dikunci seperti saat barang datang, lalu return-nya dibaca ulang karena bisa saja baru diselesaikan orang lain */
const lockOpenReturn = async (id: string, requester: JwtPayload, t: Transaction) => {
  const order = await lockOwnPurchaseOrder((await readOwnReturn(id, requester, t)).purchase_order_id!, requester, t);
  const current = await readOwnReturn(id, requester, t);
  if (current.status !== 'open') throw new ConflictError(current.status === 'done' ? 'Return ini sudah selesai' : 'Return ini sudah dibatalkan');
  return { order, current };
};

const finished = async (requester: JwtPayload, t: Transaction) => ({ status: 'done' as const, finished_at: new Date(), finished_by: await signerName(requester, t) });

/** Pengganti menambah stok tanpa tagihan dan boleh datang bertahap; return selesai saat semuanya sudah datang */
export const receiveReplacementService = async (id: string, input: ReceiveGoodsInput | undefined, file: File, requester: JwtPayload) => {
  const { amounts, received_by } = parseReceipt(input);
  const photo = parseSupplierNote(file);
  return sequelize.transaction(async (t) => {
    const { order, current } = await lockOpenReturn(id, requester, t);
    if (current.resolution !== 'replacement') throw new ConflictError('Return ini diselesaikan dengan uang kembali');

    const arrived = current.receipts.flatMap(({ items }) => items);
    const rests = current.items.map(({ purchase_order_item_id, quantity, purchase_order_item: { name, unit } }) => {
      const before = arrived.filter((row) => row.purchase_order_item_id === purchase_order_item_id).reduce((sum, row) => sum + row.quantity, 0);
      const rest = roundQuantity(quantity - before);
      const amount = amounts.get(purchase_order_item_id!) ?? 0;
      if (amount > rest) throw new ConflictError(`${name} pengganti tinggal ${formatQuantity(rest)} ${unit} yang belum datang`);
      return roundQuantity(rest - amount);
    });
    if ([...amounts.keys()].some((item_id) => !current.items.some((item) => item.purchase_order_item_id === item_id))) {
      throw invalid('items', 'Ada barang yang tidak ada di return ini');
    }
    await saveArrival(order, { lines: new Map([...amounts].map(([item_id, quantity]) => [item_id, acceptedLine(quantity)])), received_by, photo, return_order_id: id, notes: `Pengganti ${current.return_no}` }, requester, t);
    if (rests.every((rest) => rest === 0)) await updateReturnOrder(id, { ...(await finished(requester, t)), updated_by: requester.email }, t);
    return readOwnReturn(id, requester, t);
  });
};

/** Uang dari supplier mengurangi Pengeluaran di tanggal diterimanya */
export const receiveRefundService = async (id: string, input: { amount?: unknown } | undefined, file: File, requester: JwtPayload) => {
  const proof = parseTransferProof(file);
  return sequelize.transaction(async (t) => {
    const { order, current } = await lockOpenReturn(id, requester, t);
    if (current.resolution !== 'refund') throw new ConflictError('Return ini diselesaikan dengan barang pengganti');
    const items = current.items.map(({ id: item_id, quantity, purchase_order_item: { price } }) => ({ id: item_id, quantity, price }));
    const { amount } = splitRefund(items, input?.amount);
    const saved = await saveOrderFile(proof, id, 'FILE_RETURN_ORDER', requester, t);
    await recordOrderRefund(order, { amount, note: `Uang kembali ${current.return_no}`, purchase_date: wibDate(new Date()), proof: saved }, requester, t);
    await updateReturnOrder(id, { ...(await finished(requester, t)), refund_amount: amount, refund_proof_url: saved.url, updated_by: requester.email }, t);
    return readOwnReturn(id, requester, t);
  });
};

/** Barangnya tidak jadi dikembalikan, jadi masuk stok lagi */
export const cancelPurchaseReturnService = async (id: string, input: { reason?: unknown } | undefined, requester: JwtPayload) => {
  const cancel_reason = parseReason(input?.reason);
  return sequelize.transaction(async (t) => {
    const { order, current } = await lockOpenReturn(id, requester, t);
    if (current.receipts.length > 0) throw new ConflictError('Barang penggantinya sudah mulai datang, jadi return ini tidak bisa dibatalkan');
    const { company_id, owner_id } = order;
    await restoreStock(
      current.items.map(({ purchase_order_item_id, quantity }) => {
        const { id: item_id, name, unit_id, products } = order.items.find((item) => item.id === purchase_order_item_id)!;
        return { name, unit_id, products, quantity, inventory_ids: batchesOf(order, item_id) };
      }),
      { company_id, owner_id, user_id: requester.user_id, email: requester.email, notes: `Batal ${current.return_no}` },
      t
    );
    await updateReturnOrder(id, { status: 'cancelled', cancelled_at: new Date(), cancelled_by: await signerName(requester, t), cancel_reason, updated_by: requester.email }, t);
    return readOwnReturn(id, requester, t);
  });
};
