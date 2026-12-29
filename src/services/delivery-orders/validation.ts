import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parseText, requireText } from '../sales-orders/validation';
import type { CreateDeliveryOrderInput } from './types';

const parseItems = (items: CreateDeliveryOrderInput['items']): Map<string, number> => {
  if (!Array.isArray(items)) throw invalid('items', 'Jumlah yang dikirim wajib diisi');
  const quantities = new Map<string, number>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.item_id, `items[${i}].item_id`, 'Produk').toLowerCase();
    if (quantities.has(id)) throw invalid(`items[${i}].item_id`, 'Produk yang sama tidak boleh dua kali');
    if (!Number.isInteger(item.quantity) || item.quantity < 0) throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat');
    // 0 = produk itu belum ikut di pengiriman ini
    if (item.quantity > 0) quantities.set(id, item.quantity);
  });
  if (quantities.size === 0) throw invalid('items', 'Isi jumlah yang dikirim minimal untuk 1 produk');
  return quantities;
};

export const parseDeliveryOrder = (input: CreateDeliveryOrderInput = {}) => ({
  quantities: parseItems(input.items),
  shipping: {
    recipient_name: requireText(input.recipient_name, 'recipient_name', 'Nama penerima', 100),
    sender_name: parseText(input.sender_name, 'sender_name', 'Nama pengirim', 100),
    address: requireText(input.address, 'address', 'Alamat kirim', 500),
  },
});
