import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import { paidShare } from '../../utils/discount';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { formatPacked } from '../../utils/pack';
import { roundQuantity } from '../../utils/quantity';
import { resolveCompanyCode } from '../access/service';
import Company from '../company/model';
import { findClaimedPrices } from '../debit-note-items/repository';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumbers } from '../naming-series/service';
import { lockOwnPurchaseOrder, saveOrderFile } from '../purchase-orders/lock';
import type PurchaseOrder from '../purchase-orders/model';
import { parseItemAmounts } from '../purchase-orders/validation';
import { proposalFields } from '../return-orders/agreement';
import { readOffset } from '../return-orders/offset';
import { createReturnOrder, replaceReturnItems, updateReturnOrder } from '../return-orders/repository';
import type { ReviseReturnInput } from '../return-orders/types';
import { parseProposal, parseRefundAmount } from '../return-orders/validation';
import { sendReturnDocument } from '../return-orders/whatsapp';
import { OWNER_ROLE } from '../users/model';
import { lockReturn } from './lock';
import { findReturnableAmounts } from './repository';
import { getPurchaseReturnService, toCorrection } from './service';
import type { CreatePurchaseReturnInput } from './types';

type ReturnedItem = { item: PurchaseOrder['items'][number]; quantity: number };

/** `own` = jumlah di return ini sendiri, yang boleh dipakai lagi oleh usulan barunya */
const pickReturnedItems = async (order: PurchaseOrder, amounts: Map<string, number>, own: Map<string, number>, t: Transaction): Promise<ReturnedItem[]> => {
  const available = await findReturnableAmounts([order.id], t);
  return [...amounts].map(([id, quantity]) => {
    const item = order.items.find((row) => row.id === id);
    if (!item) throw invalid('items', 'Ada barang yang tidak ada di PO ini');
    const rest = roundQuantity((available.get(id) ?? 0) + (own.get(id) ?? 0));
    if (quantity > rest) throw new ConflictError(`${item.name} dari PO ini tinggal ${formatPacked(rest, item.unit, item)} yang bisa dikembalikan`);
    return { item, quantity };
  });
};

const toGoods = (items: ReturnedItem[]) => items.map(({ item: { name, unit, pack_unit, pack_size }, quantity }) => ({ name, unit, pack_unit, pack_size, quantity }));

const toRows = (return_order_id: string, items: ReturnedItem[], owner_id: string) =>
  items.map(({ item, quantity }) => ({ return_order_id, purchase_order_item_id: item.id, quantity, owner_id }));

/** Barang yang salah harganya sudah ditagih lewat debit note kembali dengan harga yang benar, supaya selisihnya tidak dibayar dua kali. Potongan supplier di PO ikut mengurangi nilainya */
const toLines = async (order: PurchaseOrder, items: ReturnedItem[], own_return_id: string | null, t: Transaction) => {
  const claimed = await findClaimedPrices([order.id], t, own_return_id);
  const share = paidShare(order);
  return items.flatMap(({ item, quantity }) => {
    const price = Number(item.price) * share;
    const claim = claimed.get(item.id);
    const corrected = claim ? roundQuantity(Math.max(0, quantity - claim.unclaimed)) : 0;
    if (corrected === 0) return [{ quantity, price }];
    if (claim!.is_waiting) throw new ConflictError(`Selisih harga ${item.name} masih ditagih lewat debit note. Tunggu jawaban supplier, atau batalkan dulu debit note-nya`);
    return [{ quantity: corrected, price: claim!.agreed_price * share }, ...(quantity > corrected ? [{ quantity: roundQuantity(quantity - corrected), price }] : [])];
  });
};

/** Rekening usaha saat return dibuat, supaya supplier tahu ke mana uangnya ditransfer */
const readBranchAccount = async (company_id: string, t: Transaction): Promise<string | null> => {
  const branch = await Company.findByPk(company_id, { attributes: ['bank_name', 'bank_account_no', 'bank_account_name'], transaction: t });
  return branch?.bank_name ? `${branch.bank_name} ${branch.bank_account_no} a.n. ${branch.bank_account_name}`.slice(0, 150) : null;
};

/** Usulan ke supplier. Stoknya baru berkurang sesudah supplier setuju, karena sebelum itu barangnya masih di sini */
export const createPurchaseReturnService = async (input: CreatePurchaseReturnInput = {}, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const amounts = parseItemAmounts(input.items, 'dikembalikan');
  const proposal = parseProposal(input);
  const photo = parseEvidence(file, 'photo', 'Foto barang', 'barang-return');
  const id = randomUUID();
  await sequelize.transaction(async (t) => {
    const order = await lockOwnPurchaseOrder(input.purchase_order_id as string, requester, t);
    const returned = await pickReturnedItems(order, amounts, new Map(), t);
    const isRefund = proposal.resolution === 'refund';
    const refund_amount = isRefund ? parseRefundAmount(await toLines(order, returned, null, t), input.refund_amount) : null;
    const { owner_id, company_id } = order;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [return_no] = await generateSerialNumbers({ type_naming_series: 'RETURN_ORDER', owner_id, prefix: 'RT', year: new Date().getFullYear(), company_code }, 1, t);
    const issued_by = await signerName(requester, t);
    await createReturnOrder(
      {
        id,
        return_no: return_no!,
        type: 'purchase',
        ...proposal,
        ...proposalFields([], { by: issued_by, goods: toGoods(returned) }),
        refund_amount,
        offset_amount: await readOffset({ sales_order_id: null, purchase_order_id: order.id }, refund_amount, t),
        refund_account: isRefund ? await readBranchAccount(company_id, t) : null,
        purchase_order_id: order.id,
        photo_url: (await saveOrderFile(photo, id, 'FILE_RETURN_ORDER', requester, t)).url,
        issued_by,
        company_id,
        owner_id,
        created_by: requester.email,
        updated_by: requester.email,
      },
      toRows(id, returned, owner_id),
      t
    );
  });
  await sendReturnDocument(id);
  return getPurchaseReturnService(id, requester);
};

const lockProposal = async (id: string, requester: JwtPayload, t: Transaction) => {
  const { order, current } = await lockReturn(id, requester, t, 'proposed', 'revising');
  return { order, current, own: new Map(current.items.map(({ purchase_order_item_id, quantity }) => [purchase_order_item_id!, quantity])) };
};

/** Semua barang PO untuk form Ubah Jumlah: isinya sekarang (`quantity`) dan paling banyaknya (`rest`) */
export const getRevisableGoodsService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    const { order, own } = await lockProposal(id, requester, t);
    const available = await findReturnableAmounts([order.id], t);
    const claimed = await findClaimedPrices([order.id], t, id);
    const share = paidShare(order);
    return order.items.flatMap(({ id: item_id, name, unit, pack_unit, pack_size, price }) => {
      const quantity = own.get(item_id) ?? 0;
      const rest = roundQuantity((available.get(item_id) ?? 0) + quantity);
      return rest > 0 ? [{ item_id, name, unit, pack_unit, pack_size, price: Number(price) * share, claimed: toCorrection(claimed.get(item_id), share), rest, quantity }] : [];
    });
  });

export const revisePurchaseReturnService = async (id: string, input: ReviseReturnInput = {}, requester: JwtPayload) => {
  const amounts = parseItemAmounts(input.items, 'dikembalikan');
  await sequelize.transaction(async (t) => {
    const { order, current, own } = await lockProposal(id, requester, t);
    const returned = await pickReturnedItems(order, amounts, own, t);
    // dihitung sebelum barangnya diganti, karena jumlah return ini sendiri ikut dibaca
    const refund_amount = current.resolution === 'refund' ? parseRefundAmount(await toLines(order, returned, id, t), input.refund_amount) : null;
    await replaceReturnItems(id, toRows(id, returned, current.owner_id), t);
    await updateReturnOrder(
      id,
      {
        ...proposalFields(current.history, { by: await signerName(requester, t), goods: toGoods(returned) }),
        refund_amount,
        offset_amount: await readOffset(current, refund_amount, t),
        updated_by: requester.email,
      },
      t
    );
  });
  await sendReturnDocument(id);
  return getPurchaseReturnService(id, requester);
};
