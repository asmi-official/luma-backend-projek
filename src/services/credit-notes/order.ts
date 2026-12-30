import type { Transaction } from 'sequelize';
import { settleWhenEnough } from '../sales-orders/instalment';
import { findSalesOrders, lockSalesOrder } from '../sales-orders/repository';
import { pickBalances, takeBalance } from './balance';
import { createUses } from './repository';

type Buyer = { owner_id: string; company_id: string; customer_phone: string };

/**
 * Saldo credit note yang dicentang memotong total sesudah promo dan potongan dari PO. Kalau saldonya menutup semuanya,
 * customer bayar Rp 0, jadi cara bayarnya Lunas. Pemakaiannya disimpan lewat save() sesudah SO-nya ada.
 */
export const useBalances = async (value: unknown, buyer: Buyer, total: number, t: Transaction) => {
  const cut = takeBalance(total, await pickBalances(value, buyer, t));
  return {
    total: cut.total,
    balance_amount: cut.balance_amount,
    isFree: cut.balance_amount > 0 && cut.total === 0,
    save: async (sales_order_id: string, updated_by: string): Promise<void> => {
      if (cut.takes.length === 0) return;
      await createUses(cut.takes.map((take) => ({ ...take, sales_order_id, owner_id: buyer.owner_id })), t);
      if (cut.total > 0) return;
      // tidak ada yang perlu dibayar: langsung lunas dan boleh dikerjakan
      await lockSalesOrder(sales_order_id, t);
      await settleWhenEnough((await findSalesOrders({ id: sales_order_id }, t))[0]!, { at: new Date() }, updated_by, t);
    },
  };
};
