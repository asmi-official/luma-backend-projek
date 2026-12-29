export interface CreateDeliveryOrderInput {
  /** item_id = id produk di Sales Order */
  items?: { item_id: string; quantity: number }[];
  recipient_name?: string;
  sender_name?: string;
  address?: string;
}
