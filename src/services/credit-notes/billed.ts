import { Op, type Transaction } from 'sequelize';
import type { BilledCredit } from '../sales-orders/invoice';
import CreditNote from './model';
import { typeLabel } from './prepare';
import { findOrderUses } from './repository';

type OrderCredit = BilledCredit & { id: string; sales_order_id: string; amount: number };

/** Credit note yang sudah disetujui untuk SO ini, terlama dulu */
export const findOrderCredits = async (sales_order_ids: string[], t?: Transaction): Promise<OrderCredit[]> =>
  (
    await CreditNote.findAll({
      where: { sales_order_id: sales_order_ids, approved_at: { [Op.ne]: null } },
      attributes: ['id', 'sales_order_id', 'note_no', 'type', 'amount', 'bill_amount'],
      order: [['approved_at', 'ASC']],
      transaction: t,
    })
  ).map(({ id, sales_order_id, note_no, type, amount, bill_amount }) => ({ id, sales_order_id, note_no, reason: typeLabel(type), amount: Number(amount), bill_amount: Number(bill_amount) }));

/** Yang memotong tagihan SO ini, untuk invoice */
export const findBilledCredits = async (sales_order_id: string, t?: Transaction): Promise<BilledCredit[]> => findOrderCredits([sales_order_id], t);

/** Credit note untuk SO ini dan saldo yang dipakainya, untuk layar penjual dan Hutang Piutang */
export const describeOrderCredits = async (sales_order_ids: string[], t?: Transaction) => {
  const [credits, uses] = [await findOrderCredits(sales_order_ids, t), await findOrderUses(sales_order_ids, t)];
  return (sales_order_id: string) => ({
    credit_notes: credits.filter((row) => row.sales_order_id === sales_order_id).map(({ id, note_no, reason, amount, bill_amount }) => ({ id, note_no, reason, amount, bill_amount })),
    balance_uses: uses.filter((row) => row.sales_order_id === sales_order_id).map(({ id, amount, credit_note }) => ({ id, amount: Number(amount), note_no: credit_note.note_no, credit_note_id: credit_note.id })),
  });
};
