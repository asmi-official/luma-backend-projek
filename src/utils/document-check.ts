import type { DocumentKind } from '../services/document-checks/types';

/** Alamat halaman frontend, tanpa garis miring di belakang; null kalau servernya belum diatur */
export const frontendUrl = (): string | null => process.env.FRONTEND_URL?.trim().replace(/\/+$/, '') || null;

/** Isi QR di dokumen resmi. Tanpa FRONTEND_URL dokumennya tetap terbit, hanya tanpa QR */
export const checkUrl = (kind: DocumentKind, check_code: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/cek/${kind}/${check_code}`;
};

/** Bank dan 4 angka terakhir, tanpa nama pemiliknya: "BCA ******1234" */
export const maskAccount = (account: string): string => {
  const end = Math.max(...[...account.matchAll(/\d/g)].map(({ index }) => index)) + 1;
  return account.slice(0, end).replace(/\d(?=(?:\D*\d){4})/g, '*');
};

/** Halaman supplier untuk menyetujui PO dan mengunduh dokumennya */
export const supplierOrderUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/pesanan-supplier/${id}`;
};

/** Halaman supplier untuk mengecek uang yang sudah ditransfer */
export const supplierPaymentUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/bukti-bayar/${id}`;
};

/** Halaman supplier untuk menyetujui promo dan melihat pemakaiannya */
export const supplierPromoUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/promo-supplier/${id}`;
};

/** Halaman supplier untuk menyetujui kesepakatan harga atau biaya */
export const supplierAgreementUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/kesepakatan-supplier/${id}`;
};

/** Halaman supplier untuk menyetujui klaim dan mengirim penggantiannya */
export const supplierClaimUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/klaim-supplier/${id}`;
};

/** Halaman customer untuk menyetujui credit note dan mengisi rekeningnya */
export const customerCreditUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/credit-note/${id}`;
};
