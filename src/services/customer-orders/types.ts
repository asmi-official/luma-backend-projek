import type { CreateTransactionInput } from '../transactions/types';

export interface CreateCustomerOrderInput
  extends Pick<CreateTransactionInput, 'payment_method' | 'bank' | 'ewallet' | 'phone' | 'items' | 'total'> {
  /** Cabang dari QR code */
  company_id?: string;
  customer_name?: string;
  /** Nomor WhatsApp; `phone` khusus OVO kalau nomornya berbeda */
  customer_phone?: string;
}
