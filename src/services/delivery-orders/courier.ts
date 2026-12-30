import sequelize from '../../databases';
import { ConflictError, invalid } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { getSalesOrderService } from '../sales-orders/service';
import { assertStatus, lockOwnOrder, pickDelivery } from './lock';
import type DeliveryOrder from './model';
import { updateDeliveryOrder } from './repository';
import { resendDeliveryNote } from './whatsapp';

const assertCourier = ({ courier }: DeliveryOrder): void => {
  if (!courier) throw new ConflictError('DO ini tidak memakai jasa angkut');
};

/** Kertas aslinya sering menyusul, atau tidak pernah kembali; DO tetap selesai tanpanya */
export const markOriginalService = async (order_id: string, id: string, input: { returned?: unknown } | undefined, requester: JwtPayload) => {
  const returned = input?.returned;
  if (typeof returned !== 'boolean') throw invalid('returned', 'Isi true atau false');
  await sequelize.transaction(async (t) => {
    const delivery = pickDelivery((await lockOwnOrder(order_id, requester, t)).deliveries, id);
    assertCourier(delivery);
    if (delivery.status !== 'received') throw new ConflictError('DO ini belum selesai');
    await updateDeliveryOrder(delivery.id, { original_returned_at: returned ? new Date() : null, updated_by: requester.email }, t);
  });
  return getSalesOrderService(order_id, requester);
};

export const resendDeliveryNoteService = async (order_id: string, id: string, requester: JwtPayload) => {
  const delivery = pickDelivery((await getSalesOrderService(order_id, requester)).deliveries, id);
  // DO tim sendiri baru dikirim ke customer sesudah diterima
  if (delivery.status !== 'received') {
    assertCourier(delivery);
    assertStatus(delivery, 'shipping');
  }
  await resendDeliveryNote(delivery.id);
  return getSalesOrderService(order_id, requester);
};
