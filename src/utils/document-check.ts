import type { DocumentKind } from '../services/document-checks/types';

/** Alamat halaman frontend, tanpa garis miring di belakang; null kalau servernya belum diatur */
const frontendUrl = (): string | null => process.env.FRONTEND_URL?.trim().replace(/\/+$/, '') || null;

/** Isi QR di dokumen resmi. Tanpa FRONTEND_URL dokumennya tetap terbit, hanya tanpa QR */
export const checkUrl = (kind: DocumentKind, check_code: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/cek/${kind}/${check_code}`;
};

/** Halaman supplier untuk menyetujui PO dan mengunduh dokumennya */
export const supplierOrderUrl = (id: string): string | null => {
  const base = frontendUrl();
  return base && `${base}/pesanan-supplier/${id}`;
};
