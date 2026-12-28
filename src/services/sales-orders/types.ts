export interface CreateSalesOrderInput {
  shop_id?: string;
  buyer_name?: string;
  contact_name?: string;
  contact_phone?: string;
  address?: string;
  customer_po_no?: string;
  note?: string;
  items?: { product_id: string; quantity: number }[];
  /** Total yang dilihat pembeli di keranjang */
  total?: number;
}

export interface SalesOrderListQuery {
  status?: string;
  company_id?: string;
  search?: string;
}
