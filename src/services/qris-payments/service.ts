import { randomBytes } from 'node:crypto';
import {
  createMidtransQris,
  expireMidtransQris,
  getMidtransQrisStatus,
  type MidtransQrisStatus,
} from '../../clients/midtrans';
import { BadRequestError, NotFoundError } from '../../utils/app-error';
import { decrypt } from '../../utils/encryption';
import sequelize from '../../databases';
import { assertQrisActive, requireConnectedGateway, resolveOwnerId } from '../payment-methods/service';

type Requester = { user_id: string; role: string };

const ORDER_ID_PATTERN = /^TRX-\d{8}-[0-9A-F]{12}$/;

// jadi nomor transaksi di struk juga, supaya owner bisa mencocokkannya dengan dashboard Midtrans
const createOrderId = (): string => {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).replace(/-/g, '');
  return `TRX-${day}-${randomBytes(6).toString('hex').toUpperCase()}`;
};

// server key milik owner peminta, jadi transaksi owner lain tidak pernah terjangkau.
// koneksi database dilepas dulu sebelum menunggu Midtrans
const getServerKey = (requester: Requester, forNewPayment = false): Promise<string> =>
  sequelize.transaction(async (t) => {
    const owner_id = await resolveOwnerId(requester, t);
    if (forNewPayment) await assertQrisActive(owner_id, t);
    return decrypt((await requireConnectedGateway(owner_id, t)).server_key);
  });

const assertOrderId = (order_id: string): void => {
  if (!ORDER_ID_PATTERN.test(order_id)) throw new NotFoundError('Pembayaran QRIS tidak ditemukan');
};

export const createQrisPaymentService = async (amount: unknown, requester: Requester) => {
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1) {
    throw new BadRequestError('Validasi gagal', [{ field: 'amount', message: 'Total pembayaran harus rupiah bulat lebih dari 0' }]);
  }

  const serverKey = await getServerKey(requester, true);
  const order_id = createOrderId();
  return { order_id, amount, ...(await createMidtransQris(serverKey, order_id, amount)) };
};

export const getQrisPaymentStatusService = async (order_id: string, requester: Requester): Promise<{ status: MidtransQrisStatus }> => {
  assertOrderId(order_id);
  return { status: await getMidtransQrisStatus(await getServerKey(requester), order_id) };
};

export const cancelQrisPaymentService = async (order_id: string, requester: Requester): Promise<{ status: MidtransQrisStatus }> => {
  assertOrderId(order_id);
  const serverKey = await getServerKey(requester);
  await expireMidtransQris(serverKey, order_id);
  // pelanggan bisa saja membayar tepat sebelum ditutup, jadi statusnya dibaca ulang
  return { status: await getMidtransQrisStatus(serverKey, order_id) };
};
