/**
 * Transaksi yang dihitung sebagai penjualan. Yang batal lewat Return tetap ikut di tanggal lunasnya, karena uangnya
 * dikurangi terpisah di tanggal kembalinya (return-orders/refund-sql.ts); kalau tidak ikut, penjualannya berkurang dua kali.
 */
export const isSold = (alias = ''): string => `(${alias}status = 'paid' OR ${alias}return_order_id IS NOT NULL)`;
