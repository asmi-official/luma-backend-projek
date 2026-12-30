import type { DeliveryStage } from './types';
import { invalid } from '../../utils/app-error';
import { assertUuid } from '../../utils/quantity';
import { parseText, requireText } from '../sales-orders/validation';
import { parsePhone } from '../transactions/validation';
import type { CreateDeliveryOrderInput } from './types';

const MAX_SHIPPING_COST = 1_000_000_000;

/** `verb` = apa yang dilakukan pada barangnya, untuk pesannya */
export const parseQuantities = (items: unknown, verb: 'dikirim' | 'dikembalikan'): Map<string, number> => {
  if (!Array.isArray(items)) throw invalid('items', `Jumlah yang ${verb} wajib diisi`);
  const quantities = new Map<string, number>();
  items.forEach((item, i) => {
    const id = assertUuid(item?.item_id, `items[${i}].item_id`, 'Produk').toLowerCase();
    if (quantities.has(id)) throw invalid(`items[${i}].item_id`, 'Produk yang sama tidak boleh dua kali');
    if (!Number.isInteger(item.quantity) || item.quantity < 0) throw invalid(`items[${i}].quantity`, 'Jumlah harus bilangan bulat');
    // 0 = produk itu tidak ikut
    if (item.quantity > 0) quantities.set(id, item.quantity);
  });
  if (quantities.size === 0) throw invalid('items', `Isi jumlah yang ${verb} minimal untuk 1 produk`);
  return quantities;
};

const parseShippingCost = (value: unknown): string => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_SHIPPING_COST) throw invalid('shipping_cost', 'Ongkir wajib diisi dalam rupiah');
  return String(value);
};

/** Surat jalan yang terbit harus sudah jelas: siapa yang membawa dan siapa yang menanggung ongkirnya */
const parseCourier = (input: CreateDeliveryOrderInput) => {
  const courier = parseText(input.courier, 'courier', 'Jasa angkut', 50);
  if (!courier) {
    return { courier, sender_name: parseText(input.sender_name, 'sender_name', 'Nama pengirim', 100), driver_phone: null, vehicle_no: null, shipping_paid_by: null, shipping_cost: null };
  }
  const { shipping_paid_by } = input;
  if (shipping_paid_by !== 'company' && shipping_paid_by !== 'customer') throw invalid('shipping_paid_by', 'Pilih siapa yang menanggung ongkir');
  return {
    courier,
    sender_name: requireText(input.sender_name, 'sender_name', 'Nama driver', 100),
    driver_phone: parsePhone(input.driver_phone, 'driver_phone', 'HP driver'),
    vehicle_no: requireText(input.vehicle_no, 'vehicle_no', 'Plat nomor', 20).toUpperCase(),
    shipping_paid_by,
    // yang dibayar customer langsung ke driver bukan pengeluaran penjual
    shipping_cost: shipping_paid_by === 'company' ? parseShippingCost(input.shipping_cost) : null,
  };
};

export const parseShipping = (input: CreateDeliveryOrderInput = {}) => ({
  recipient_name: requireText(input.recipient_name, 'recipient_name', 'Nama penerima', 100),
  address: requireText(input.address, 'address', 'Alamat kirim', 500),
  ...parseCourier(input),
});

const STAGES: DeliveryStage[] = ['running', 'checking', 'received', 'cancelled'];

export const parseDeliveryStage = (value: unknown): DeliveryStage => {
  const stage = STAGES.find((known) => known === (value || 'running'));
  if (!stage) throw invalid('status', `Status harus salah satu dari: ${STAGES.join(', ')}`);
  return stage;
};

export const parseDeliveryOrder = (input: CreateDeliveryOrderInput = {}) => ({
  quantities: parseQuantities(input.items, 'dikirim'),
  shipping: parseShipping(input),
});
