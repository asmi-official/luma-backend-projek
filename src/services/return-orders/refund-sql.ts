// Uang kembali ke customer lewat return mengurangi penjualan di tanggal uangnya dikembalikan (counted_at), bukan di tanggal penjualannya, supaya
// laporan yang sudah lewat tidak berubah. Return dari SO yang belum lunas menunggu SO-nya lunas, karena penjualannya belum ada. Jumlah terjual tidak ikut berkurang. Dipakai semua query laporan penjualan.
const refunded = (company: string, start: string, end: string) => `
  r.type = 'sales' AND r.company_id ${company} AND r.status = 'done' AND r.resolution = 'refund' AND NOT r.is_test
    AND r.counted_at >= ${start} AND r.counted_at < ${end}`;

// Credit note yang disetujui customer juga mengurangi penjualan, di tanggal yang lebih akhir antara persetujuannya dan lunasnya SO.
// Bagian yang disimpan jadi saldo baru mengurangi penjualan saat dipakai, karena total SO yang memakainya sudah lebih kecil
const CREDIT_COUNTED_AT = 'GREATEST(cn.approved_at, so.paid_at)';
const credited = (company: string, start: string, end: string) => `
  SELECT cn.company_id, cn.bill_amount + cn.transfer_amount AS refund_amount, ${CREDIT_COUNTED_AT} AS counted_at
  FROM credit_notes cn JOIN sales_orders so ON so.id = cn.sales_order_id
  WHERE cn.company_id ${company} AND cn.approved_at IS NOT NULL AND cn.bill_amount + cn.transfer_amount > 0 AND so.paid_at IS NOT NULL AND NOT so.is_test
    AND ${CREDIT_COUNTED_AT} >= ${start} AND ${CREDIT_COUNTED_AT} < ${end}`;

/** Satu baris per return atau credit note: company_id, refund_amount, counted_at. `company` = kondisi cabangnya, mis. "= :company_id" */
export const returnRefunds = (company: string, start: string, end: string): string => `
  SELECT r.company_id, r.refund_amount, r.counted_at FROM return_orders r WHERE ${refunded(company, start, end)}
  UNION ALL ${credited(company, start, end)}`;

/** Satu baris per produk di return: product_id, refund_amount, counted_at */
export const returnRefundItems = (company: string, start: string, end: string): string => `
  SELECT si.product_id, i.refund_amount, r.counted_at
  FROM return_orders r JOIN return_order_items i ON i.return_order_id = r.id JOIN sales_order_items si ON si.id = i.sales_order_item_id
  WHERE ${refunded(company, start, end)}`;
