export interface SupplierInput {
  company_id?: unknown;        // cabang yang membeli dari supplier ini, hanya saat dibuat
  name?: unknown;
  contact_name?: unknown;      // penanggung jawab yang dihubungi dan dituju PO
  phone?: unknown;             // nomor WhatsApp penanggung jawab
  email?: unknown;             // satu-satunya yang boleh kosong
  address?: unknown;
  bank_name?: unknown;         // rekening untuk membayar supplier
  bank_account_no?: unknown;
  bank_account_name?: unknown;
  active?: unknown;            // false = tidak dipakai lagi, datanya tetap ada
}
