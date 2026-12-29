export interface SupplierInput {
  company_id?: unknown;        // cabang yang membeli dari supplier ini, hanya saat dibuat
  name?: unknown;
  phone?: unknown;             // nomor WhatsApp, boleh kosong
  address?: unknown;
  bank_name?: unknown;         // rekening untuk membayar supplier; ketiganya atau tidak sama sekali
  bank_account_no?: unknown;
  bank_account_name?: unknown;
}
