// Uang kembali ke customer lewat return mengurangi penjualan di tanggal uangnya dikembalikan (counted_at), bukan di tanggal penjualannya, supaya
// laporan yang sudah lewat tidak berubah. Return dari SO yang belum lunas menunggu SO-nya lunas, karena penjualannya belum ada. Jumlah terjual tidak ikut berkurang. Dipakai semua query laporan penjualan.
const refunded = (company: string, start: string, end: string) => `
  r.type = 'sales' AND r.company_id ${company} AND r.status = 'done' AND r.resolution = 'refund' AND NOT r.is_test
    AND r.counted_at >= ${start} AND r.counted_at < ${end}`;

/** Satu baris per return: company_id, refund_amount, counted_at. `company` = kondisi cabangnya, mis. "= :company_id" */
export const returnRefunds = (company: string, start: string, end: string): string => `
  SELECT r.company_id, r.refund_amount, r.counted_at FROM return_orders r WHERE ${refunded(company, start, end)}`;

/** Satu baris per produk di return: product_id, refund_amount, counted_at */
export const returnRefundItems = (company: string, start: string, end: string): string => `
  SELECT si.product_id, i.refund_amount, r.counted_at
  FROM return_orders r JOIN return_order_items i ON i.return_order_id = r.id JOIN sales_order_items si ON si.id = i.sales_order_item_id
  WHERE ${refunded(company, start, end)}`;
