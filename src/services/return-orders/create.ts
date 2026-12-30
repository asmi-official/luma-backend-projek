import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../databases';
import { refundShare } from '../../utils/discount';
import { parseEvidence } from '../../utils/file-signature';
import type { JwtPayload } from '../../utils/jwt';
import { resolveCompanyCode } from '../access/service';
import { signerName } from '../delivery-orders/lock';
import { generateSerialNumbers } from '../naming-series/service';
import type SalesOrder from '../sales-orders/model';
import { OWNER_ROLE } from '../users/model';
import { proposalFields } from './agreement';
import { lockReturn, saveReturnFile } from './lock';
import { readOffset } from './offset';
import { createReturnOrder, replaceReturnItems, updateReturnOrder } from './repository';
import { getReturnOrderService } from './service';
import { lockSource, pickReturnedItems, readSourceGoods, type ReturnedItem } from './source';
import type { CreateReturnOrderInput, ReviseReturnInput } from './types';
import { parseProposal, parseRefundAmount, parseReturnedQuantities } from './validation';
import { sendReturnDocument } from './whatsapp';

const toGoods = (items: ReturnedItem[]) => items.map(({ item: { product_name, unit, pack_unit, pack_size }, quantity }) => ({ name: product_name, unit, pack_unit, pack_size, quantity }));

const toRows = (return_order_id: string, items: ReturnedItem[], owner_id: string) =>
  items.map(({ item, quantity }) => ({ return_order_id, sales_order_item_id: item.id, quantity, owner_id }));

/** Potongan di SO ikut mengurangi nilai barang yang dikembalikan */
const toLines = (items: ReturnedItem[], order: SalesOrder) => items.map(({ item, quantity }) => ({ quantity, price: Number(item.price) * refundShare(order) }));

/** Usulan dari penjual. Belum resmi: customer menerima PDF dan link-nya di WhatsApp untuk menyetujui atau minta diubah */
export const createReturnOrderService = async (input: CreateReturnOrderInput = {}, file: Express.Multer.File | undefined, requester: JwtPayload) => {
  const kind = input.kind === 'unfulfilled' ? 'unfulfilled' : 'damaged';
  // barang yang tidak pernah dikirim tidak punya foto, dan hanya bisa diganti uang
  const proposal = parseProposal(kind === 'unfulfilled' ? { ...input, resolution: 'refund' } : input);
  const quantities = parseReturnedQuantities(input.items);
  const photo = kind === 'damaged' ? parseEvidence(file, 'photo', 'Foto barang', 'barang-return') : null;
  const id = randomUUID();
  await sequelize.transaction(async (t) => {
    const source = await lockSource(input, requester, t);
    const { returned, rest } = await pickReturnedItems(source, quantities, new Map(), t);
    const { id: sales_order_id, owner_id, company_id } = source.locked.order;
    const company_code = await resolveCompanyCode({ user_id: owner_id, role: OWNER_ROLE }, t);
    const [return_no] = await generateSerialNumbers({ type_naming_series: 'RETURN_ORDER', owner_id, prefix: 'RT', year: new Date().getFullYear(), company_code }, 1, t);
    const issued_by = await signerName(requester, t);
    const refund_amount = proposal.resolution === 'refund' ? parseRefundAmount(toLines(returned, source.locked.order), kind === 'damaged' ? input.refund_amount : undefined) : null;
    await createReturnOrder(
      {
        id,
        return_no: return_no!,
        kind,
        ...proposal,
        ...proposalFields([], { by: issued_by, goods: toGoods(returned), rest: toGoods(rest) }),
        refund_amount,
        offset_amount: await readOffset({ sales_order_id, purchase_order_id: null }, refund_amount, t),
        sales_order_id,
        delivery_order_id: source.delivery?.id ?? null,
        photo_url: photo && (await saveReturnFile(photo, id, requester, t)),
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
  return getReturnOrderService(id, requester);
};

const lockProposal = async (id: string, requester: JwtPayload, t: Transaction) => {
  const { locked, current } = await lockReturn(id, requester, t, 'proposed', 'revising');
  const delivery = locked.deliveries.find((row) => row.id === current.delivery_order_id) ?? null;
  const own = new Map(current.items.map(({ sales_order_item_id, quantity }) => [sales_order_item_id!, quantity]));
  return { source: { locked, delivery }, current, own };
};

export const getRevisableGoodsService = (id: string, requester: JwtPayload) =>
  sequelize.transaction(async (t) => {
    const { source, own } = await lockProposal(id, requester, t);
    return readSourceGoods(source, own, t);
  });

/** Jumlahnya masih boleh berubah selama belum disetujui; setiap perubahan harus disetujui lagi */
export const reviseReturnOrderService = async (id: string, input: ReviseReturnInput = {}, requester: JwtPayload) => {
  const quantities = parseReturnedQuantities(input.items);
  await sequelize.transaction(async (t) => {
    const { source, current, own } = await lockProposal(id, requester, t);
    const { returned, rest } = await pickReturnedItems(source, quantities, own, t);
    await replaceReturnItems(id, toRows(id, returned, current.owner_id), t);
    const refund_amount = current.resolution === 'refund' ? parseRefundAmount(toLines(returned, source.locked.order), current.kind === 'damaged' ? input.refund_amount : undefined) : null;
    await updateReturnOrder(
      id,
      {
        ...proposalFields(current.history, { by: await signerName(requester, t), goods: toGoods(returned), rest: toGoods(rest) }),
        refund_amount,
        offset_amount: await readOffset(current, refund_amount, t),
        updated_by: requester.email,
      },
      t
    );
  });
  await sendReturnDocument(id);
  return getReturnOrderService(id, requester);
};
