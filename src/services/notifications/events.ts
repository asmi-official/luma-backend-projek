import { Transaction } from 'sequelize';
import logger from '../../config/logger';
import { LOW_STOCK_LIMIT } from '../products/model';
import type { NotificationCreationAttributes } from './model';
import { createNotifications } from './repository';

export interface SoldProduct {
  product_id: string;
  product_name: string;
  stock_before: number;
  stock_after: number;
}

interface SoldTransaction {
  id: string;
  transaction_no: string;
  total: string | number;
  company_id: string;
  owner_id: string;
}

interface ProductCopyResult {
  company_name: string;
  copied: number;
  updated: number;
  without_category: number;
  missing_categories: { name: string; products: number }[];
}

type Publication = { id: string; company_id: string | null; owner_id: string };

/** Hanya saat stoknya baru melewati batas, supaya produk yang sama tidak dikabarkan di setiap penjualan */
const stockNotifications = (products: SoldProduct[], { company_id, owner_id }: SoldTransaction): NotificationCreationAttributes[] =>
  products.flatMap(({ product_id, product_name, stock_before, stock_after }): NotificationCreationAttributes[] => {
    const base = { menu: 'Produk', reference_id: product_id, company_id, owner_id };
    if (stock_after === 0 && stock_before > 0) {
      return [{ ...base, type: 'STOCK_EMPTY', title: 'Stok habis', message: `${product_name} habis dan tidak bisa dijual di Kasir sampai stoknya diisi.` }];
    }
    if (stock_after <= LOW_STOCK_LIMIT && stock_before > LOW_STOCK_LIMIT) {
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

/** Laporan salin produk, hanya bila ada yang dilewati karena kategorinya belum ada di cabang tujuan */
export const notifyProductCopy = async (
  source: { id: string; company_name: string },
  { owner_id, user_id }: { owner_id: string; user_id: string },
  results: ProductCopyResult[],
  t: Transaction
): Promise<void> => {
  const incomplete = results.filter((result) => result.without_category > 0);
  if (incomplete.length === 0) return;
  const total = (key: 'copied' | 'updated' | 'without_category') => results.reduce((sum, result) => sum + result[key], 0);
  const reasons = incomplete.map(
    ({ company_name, missing_categories }) => `${company_name}: ${missing_categories.map(({ name, products }) => `${name} (${products} produk)`).join(', ')}`
  );
  await createNotifications(
    [
      {
        type: 'PRODUCT_COPY_SKIPPED',
        title: `${total('without_category')} produk dilewati saat disalin`,
        message:
          `Salin dari ${source.company_name}: ${total('copied')} produk baru, ${total('updated')} diperbarui, ${total('without_category')} dilewati ` +
          `karena kategorinya belum ada. ${reasons.join('; ')}. Salin kategorinya dulu, lalu salin lagi produknya.`,
        menu: 'Produk',
        reference_id: source.id,
        company_id: source.id,
        owner_id,
        user_id,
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
