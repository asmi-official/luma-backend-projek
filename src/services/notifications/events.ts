import { Transaction } from 'sequelize';
import logger from '../../config/logger';
import { LOW_STOCK_LIMIT } from '../products/model';
import type ReturnOrder from '../return-orders/model';
import type { NotificationCreationAttributes } from './model';
import { createNotifications } from './repository';

export interface SoldProduct {
  product_id: string;
  product_name: string;
  stock_before: number;
  stock_after: number;
  /** Dibuat saat dipesan: angkanya jumlah yang bisa dibuat dari bahannya */
  made_to_order?: boolean;
}

interface SoldTransaction {
  id: string;
  transaction_no: string;
  total: string | number;
  company_id: string;
  owner_id: string;
}

type Publication = { id: string; company_id: string | null; owner_id: string };

/** Hanya saat stoknya baru melewati batas, supaya produk yang sama tidak dikabarkan di setiap penjualan */
const stockNotifications = (products: SoldProduct[], { company_id, owner_id }: SoldTransaction): NotificationCreationAttributes[] =>
  products.flatMap(({ product_id, product_name, stock_before, stock_after, made_to_order }): NotificationCreationAttributes[] => {
    const isEmpty = stock_after === 0 && stock_before > 0;
    const isLow = stock_after <= LOW_STOCK_LIMIT && stock_before > LOW_STOCK_LIMIT;
    const base = { menu: 'Produk', reference_id: product_id, company_id, owner_id };
    if (made_to_order && isEmpty) {
      return [{ ...base, type: 'STOCK_EMPTY', title: 'Bahan habis', message: `Bahan ${product_name} habis, jadi tidak bisa dijual di Kasir sampai bahannya diisi di Inventory.` }];
    }
    if (made_to_order && isLow) {
      return [{ ...base, type: 'STOCK_LOW', title: 'Bahan menipis', message: `Bahan ${product_name} cukup untuk ${stock_after} lagi.` }];
    }
    if (isEmpty) {
      return [{ ...base, type: 'STOCK_EMPTY', title: 'Stok habis', message: `${product_name} habis dan tidak bisa dijual di Kasir sampai stoknya diisi.` }];
    }
    if (isLow) {
      return [{ ...base, type: 'STOCK_LOW', title: 'Stok menipis', message: `${product_name} tersisa ${stock_after}.` }];
    }
    return [];
  });

/** Kabar stok sesudah penjualan apa pun, di transaksi database yang sama dengan pengurangan stoknya */
export const notifySale = async (transaction: SoldTransaction, products: SoldProduct[], t: Transaction): Promise<void> => {
  const notifications = stockNotifications(products, transaction);
  if (notifications.length > 0) await createNotifications(notifications, t);
};

/** Pembayaran lewat Midtrans yang baru lunas. `short` = nama produk yang stoknya kurang */
export const notifyPayment = async (transaction: SoldTransaction, short: string[], t: Transaction): Promise<void> => {
  const paid = `Rp${Number(transaction.total).toLocaleString('id-ID')} untuk ${transaction.transaction_no} sudah masuk`;
  await createNotifications(
    [
      {
        ...(short.length > 0
          ? { type: 'PAYMENT_STOCK_SHORT', title: 'Pembayaran masuk, stok kurang', message: `${paid}, tetapi stoknya kurang: ${short.join(', ')}.` }
          : { type: 'PAYMENT_SUCCESS', title: 'Pembayaran berhasil', message: `${paid}.` }),
        menu: 'Riwayat Transaksi',
        reference_id: transaction.id,
        company_id: transaction.company_id,
        owner_id: transaction.owner_id,
      },
    ],
    t
  );
};

/** Transaksi lunas yang dibatalkan, supaya Owner tahu siapa yang membatalkan dan alasannya */
export const notifyRefund = async (
  transaction: SoldTransaction & { refunder?: { full_name: string } | null },
  reason: string,
  t: Transaction
): Promise<void> => {
  const amount = `Rp${Number(transaction.total).toLocaleString('id-ID')}`;
  await createNotifications(
    [
      {
        type: 'TRANSACTION_REFUNDED',
        title: 'Transaksi dibatalkan',
        message: `${transaction.refunder?.full_name ?? 'Karyawan'} membatalkan ${transaction.transaction_no} senilai ${amount}. Alasan: ${reason}`,
        menu: 'Riwayat Transaksi',
        reference_id: transaction.id,
        company_id: transaction.company_id,
        owner_id: transaction.owner_id,
      },
    ],
    t
  );
};

/** Pesanan partai baru, satu kabar per SO karena tiap SO milik cabang yang berbeda */
export const notifySalesOrders = async (
  orders: { id: string; so_no: string; buyer_name: string; total: string | number; company_id: string; owner_id: string }[],
  t: Transaction
): Promise<void> => {
  await createNotifications(
    orders.map(({ id, so_no, buyer_name, total, company_id, owner_id }) => ({
      type: 'SALES_ORDER_NEW',
      title: 'Pesanan partai baru',
      message: `${buyer_name} memesan ${so_no} senilai Rp${Number(total).toLocaleString('id-ID')}. Terima atau tolak pesanannya.`,
      menu: 'Sales Order',
      reference_id: id,
      company_id,
      owner_id,
    })),
    t
  );
};

type OrderEvent = { id: string; so_no: string; buyer_name: string; total: string | number; company_id: string; owner_id: string };

const notifyOrder = (
  { id, company_id, owner_id }: OrderEvent,
  notification: Pick<NotificationCreationAttributes, 'type' | 'title' | 'message'>,
  t: Transaction
) => createNotifications([{ ...notification, menu: 'Sales Order', reference_id: id, company_id, owner_id }], t);

export const notifySalesOrderPaid = async (order: OrderEvent & { status: string }, t: Transaction): Promise<void> => {
  const next = order.status === 'sent' ? '' : ' Pesanannya bisa dikerjakan dan dikirim.';
  const message = `${order.buyer_name} melunasi ${order.so_no} senilai Rp${Number(order.total).toLocaleString('id-ID')}.${next}`;
  await notifyOrder(order, { type: 'SALES_ORDER_PAID', title: 'Sales Order lunas', message }, t);
};

/** DP-nya sudah cukup */
export const notifySalesOrderDeposit = async (order: OrderEvent & { deposit_amount: string | number | null }, t: Transaction): Promise<void> => {
  const message = `DP Rp${Number(order.deposit_amount).toLocaleString('id-ID')} untuk ${order.so_no} dari ${order.buyer_name} sudah masuk. Pesanannya bisa mulai dikerjakan.`;
  await notifyOrder(order, { type: 'SALES_ORDER_DEPOSIT', title: 'DP sudah masuk', message }, t);
};

/** Jawaban customer atas syarat DP atau Tempo. change = yang ia minta diubah, null = ia setuju */
export const notifyTermsAnswer = async (order: OrderEvent & { payment_term: string }, change: string | null, t: Transaction): Promise<void> => {
  const content =
    change === null
      ? {
          type: 'SALES_ORDER_APPROVED' as const,
          title: 'Syarat bayar disetujui customer',
          message: `${order.buyer_name} menyetujui ${order.so_no}. ${order.payment_term === 'tempo' ? 'Pesanannya bisa mulai dikerjakan.' : 'Tinggal menunggu DP-nya.'}`,
        }
      : { type: 'SALES_ORDER_CHANGE' as const, title: 'Customer minta syarat diubah', message: `${order.buyer_name} minta ${order.so_no} diubah: ${change}` };
  await notifyOrder(order, content, t);
};

export const notifyTransferProof = async (order: OrderEvent, t: Transaction): Promise<void> => {
  const message = `${order.buyer_name} mengirim bukti transfer untuk ${order.so_no}. Cocokkan dengan uang yang masuk ke rekening.`;
  await notifyOrder(order, { type: 'SALES_ORDER_TRANSFER', title: 'Cek bukti transfer', message }, t);
};

/** Customer membayar SO yang sudah lunas atau batal, jadi uangnya perlu dikembalikan */
export const notifyDoublePayment = async (
  { id, total, company_id, owner_id }: Omit<SoldTransaction, 'transaction_no'>,
  { so_no, paid_at }: { so_no: string; paid_at: Date | null },
  t: Transaction
): Promise<void> => {
  const message = `Rp${Number(total).toLocaleString('id-ID')} masuk lagi untuk ${so_no} yang sudah ${paid_at ? 'lunas' : 'dibatalkan'}. Kembalikan uangnya lalu refund transaksinya.`;
  await createNotifications(
    [{ type: 'SALES_ORDER_DOUBLE_PAID', title: 'Pembayaran ganda', message, menu: 'Riwayat Transaksi', reference_id: id, company_id, owner_id }],
    t
  );
};

/** Uang di laci tidak cocok saat kasir ditutup. `difference` negatif = kurang */
export const notifyShiftDifference = async (
  shift: { id: string; note: string | null; company_id: string; owner_id: string; cashier?: { full_name: string } | null },
  difference: number,
  t: Transaction
): Promise<void> => {
  const amount = `Rp${Math.abs(difference).toLocaleString('id-ID')}`;
  await createNotifications(
    [
      {
        type: 'SHIFT_DIFFERENCE',
        title: difference < 0 ? 'Uang kasir kurang' : 'Uang kasir lebih',
        message: `Kasir ${shift.cashier?.full_name ?? '-'} ditutup dengan uang ${difference < 0 ? 'kurang' : 'lebih'} ${amount}.${shift.note ? ` Catatan: ${shift.note}` : ''}`,
        menu: 'Riwayat Transaksi',
        reference_id: shift.id,
        company_id: shift.company_id,
        owner_id: shift.owner_id,
      },
    ],
    t
  );
};

/**
 * Hasil tayang terjadwal; `error` null berarti terposting. Notifikasi yang gagal disimpan hanya dicatat di log,
 * supaya konten yang sudah tayang tidak ikut ditandai gagal lalu diposting dua kali.
 */
export const notifyPublications = async (publications: Publication[], channel: string | null, error: string | null): Promise<void> => {
  if (publications.length === 0) return;
  const target = channel ? ` di ${channel}` : '';
  const content = error
    ? { type: 'CONTENT_FAILED' as const, title: 'Konten tidak jadi tayang', message: `Konten${target} tidak jadi tayang: ${error}` }
    : { type: 'CONTENT_PUBLISHED' as const, title: 'Konten sudah tayang', message: `Konten${target} sudah tayang sesuai jadwal.` };
  try {
    await createNotifications(
      publications.map(({ id, company_id, owner_id }) => ({ ...content, menu: 'Jadwal Tayang', reference_id: id, company_id, owner_id }))
    );
  } catch (err) {
    logger.error(`[notifications] kabar tayang gagal disimpan: ${err instanceof Error ? err.message : String(err)}`);
  }
};

export const notifyDeliveryReceipt = async (order: OrderEvent, do_no: string, t: Transaction): Promise<void> => {
  const message = `${order.buyer_name} mengunggah foto surat jalan ${do_no}. Cek nomor DO, jumlah, dan tanda tangannya.`;
  await notifyOrder(order, { type: 'DELIVERY_RECEIPT', title: 'Cek foto surat jalan', message }, t);
};

/** Jawaban customer atau supplier atas usulan return */
export const notifyReturnAnswer = async (
  { id, type: return_type, company_id, owner_id }: Pick<ReturnOrder, 'id' | 'type' | 'company_id' | 'owner_id'>,
  notification: Pick<NotificationCreationAttributes, 'type' | 'title' | 'message'>,
  t: Transaction
): Promise<void> => {
  await createNotifications([{ ...notification, menu: 'Return', reference_id: id, details: { return_type }, company_id, owner_id }], t);
};

type PurchaseOrderEvent = { id: string; po_no: string; supplier_name: string; company_id: string; owner_id: string };

/** Jawaban supplier dari link PO. change = yang ia minta diubah, null = ia setuju */
export const notifySupplierAnswer = async ({ id, po_no, supplier_name, company_id, owner_id }: PurchaseOrderEvent, change: string | null, t: Transaction): Promise<void> => {
  const content =
    change === null
      ? { type: 'PURCHASE_ORDER_APPROVED' as const, title: 'PO disetujui supplier', message: `${supplier_name} menyetujui ${po_no}. PO-nya sekarang resmi.` }
      : { type: 'PURCHASE_ORDER_CHANGE' as const, title: 'Supplier minta PO diubah', message: `${supplier_name} minta ${po_no} diubah: ${change}` };
  await createNotifications([{ ...content, menu: 'Purchase Order', reference_id: id, company_id, owner_id }], t);
};

/** Jawaban supplier atas bukti bayar. note = keterangannya kalau uangnya belum masuk, null = sudah diterima */
export const notifyPaymentAnswer = async (
  { id, po_no, supplier_name, company_id, owner_id }: PurchaseOrderEvent,
  { amount, is_auto_confirmed }: { amount: number; is_auto_confirmed: boolean },
  note: string | null,
  t: Transaction
): Promise<void> => {
  const money = `Rp${amount.toLocaleString('id-ID')}`;
  const content =
    note === null
      ? { type: 'PURCHASE_PAYMENT_RECEIVED' as const, title: 'Uang diterima supplier', message: `${is_auto_confirmed ? `Dikonfirmasi otomatis karena ${supplier_name} tidak menjawab dalam 3 hari:` : `${supplier_name} sudah menerima`} ${money} untuk ${po_no}.` }
      : { type: 'PURCHASE_PAYMENT_DENIED' as const, title: 'Uang belum diterima supplier', message: `${supplier_name} belum menerima ${money} untuk ${po_no}: ${note}` };
  await createNotifications([{ ...content, menu: 'Purchase Order', reference_id: id, company_id, owner_id }], t);
};

/** Hutang ke supplier yang mendekati atau tepat di jatuh temponya */
export const notifyPayableDue = async ({ id, company_id, owner_id }: PurchaseOrderEvent, message: string): Promise<void> => {
  await createNotifications([{ type: 'PAYABLE_DUE', title: 'Hutang jatuh tempo', message, menu: 'Hutang Piutang', reference_id: id, company_id, owner_id }]);
};

type ReferenceEvent = { id: string; company_id: string; owner_id: string };
type NotificationText = Pick<NotificationCreationAttributes, 'type' | 'title' | 'message'>;

/** Promo, kesepakatan, dan debit note ada di satu menu; yang dibuka ditentukan jenis notifikasinya */
const notifyClaimMenu = async ({ id, company_id, owner_id }: ReferenceEvent, text: NotificationText, t?: Transaction): Promise<void> => {
  await createNotifications([{ ...text, menu: 'Debit & Credit Note', reference_id: id, company_id, owner_id }], t);
};

export const notifyTradePromo = notifyClaimMenu;
export const notifyAgreement = notifyClaimMenu;
export const notifyDebitNote = notifyClaimMenu;
export const notifyCreditNote = notifyClaimMenu;
