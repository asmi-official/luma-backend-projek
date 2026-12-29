import type { Transaction } from 'sequelize';
import { ConflictError, NotFoundError } from '../../utils/app-error';
import type { JwtPayload } from '../../utils/jwt';
import { assertUuid } from '../../utils/quantity';
import type SalesOrderItem from '../sales-order-items/model';
import type SalesOrder from '../sales-orders/model';
import type { SalesOrderStatus } from '../sales-orders/model';
import { lockSalesOrder } from '../sales-orders/repository';
import { readOwnOrder } from '../sales-orders/service';
import { findUserById } from '../users/repository';
import type DeliveryOrder from './model';
import type { DeliveryOrderStatus } from './model';
import { findDeliveryOrders } from './repository';

export type OrderWithItems = SalesOrder & { items: SalesOrderItem[] };

export interface LockedOrder {
  order: OrderWithItems;
  status: SalesOrderStatus;
  deliveries: DeliveryOrder[];
}

/** SO-nya dikunci, supaya dua DO yang dibuat bersamaan tidak mengirim sisa yang sama */
export const lockOwnOrder = async (id: string, requester: JwtPayload, t: Transaction): Promise<LockedOrder> => {
  const order = (await readOwnOrder(id, requester, t)) as OrderWithItems;
  const { status } = (await lockSalesOrder(id, t))!;
  return { order, status, deliveries: await findDeliveryOrders(id, t) };
};

/** Nama yang bertanggung jawab atas satu langkah dokumen */
export const signerName = async ({ user_id, email }: JwtPayload, t: Transaction): Promise<string> => (await findUserById(user_id, t))?.full_name ?? email;

export const pickDelivery = (deliveries: DeliveryOrder[], id: string): DeliveryOrder => {
  const delivery = deliveries.find((row) => row.id === assertUuid(id, 'id', 'DO').toLowerCase());
  if (!delivery) throw new NotFoundError('DO tidak ditemukan');
  return delivery;
};

const STATUS_MESSAGES: Record<DeliveryOrderStatus, string> = {
  shipping: 'Belum ada foto surat jalan yang perlu dicek',
  checking: 'Foto surat jalannya masih menunggu dicek',
  received: 'DO ini sudah selesai',
  cancelled: 'DO ini sudah dibatalkan',
};

export const assertStatus = ({ status }: DeliveryOrder, ...allowed: DeliveryOrderStatus[]): void => {
  if (!allowed.includes(status)) throw new ConflictError(STATUS_MESSAGES[status]);
};
